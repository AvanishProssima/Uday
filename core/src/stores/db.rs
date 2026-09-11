//! Centralized Postgres connection-pool factory.
//!
//! `core` connects to Postgres from many places ([`crate::stores::postgres::PostgresStore`],
//! [`crate::oauth::store::PostgresOAuthStore`], and several `bin/` tools). Every pool was
//! historically built with [`tokio_postgres::NoTls`], which **silently ignores** the
//! `sslmode` query parameter in the connection string — so traffic was always plaintext.
//! Amazon RDS requires TLS, so we need a real TLS connector.
//!
//! But the local Docker dev postgres has `ssl = off` and no cert files, so a TLS
//! connector cannot complete the handshake against it. We support both worlds by
//! selecting the connector from the `CORE_DB_TLS` env var:
//!
//! | `CORE_DB_TLS` | Connector        | Use when                          |
//! |--------------|------------------|-----------------------------------|
//! | `require` (default) | rustls (encrypt, no CA verify) | RDS / production |
//! | `disable`    | `NoTls`          | Local Docker dev (`ssl = off`)    |
//!
//! Because `Pool<PostgresConnectionManager<NoTls>>` and
//! `Pool<PostgresConnectionManager<MakeRustlsConnect>>` are distinct concrete types
//! (the connector is a type parameter), we expose a [`DbPool`] enum wrapping either.
//! [`DbPool::get`] returns a [`DbConnection`] whose `Deref` target is
//! [`tokio_postgres::Client`], so existing call sites — `c.query(...)`,
//! `c.execute(...)`, `c.build_transaction()` — compile unchanged regardless of the
//! underlying connector.

use std::ops::Deref;
use std::ops::DerefMut;
use std::str::FromStr;
use std::sync::Arc;
use std::time::Duration;

use anyhow::{anyhow, Result};
use bb8::Pool;
use bb8::PooledConnection;
use bb8_postgres::PostgresConnectionManager;
use tokio_postgres::Client;
use tokio_postgres::NoTls;

use crate::utils::emit_readiness_probe;

/// The TLS mode for outbound Postgres connections.
///
/// Mirrors libpq's `sslmode` for the two modes we need. `Prefer` (opportunistic
/// TLS with plaintext fallback) is intentionally not supported:
/// `tokio-postgres-rustls` does not implement that fallback, and a half-open
/// connection is worse than an explicit choice.
pub enum DbTlsMode {
    /// Require TLS, do not verify the server certificate (sslmode=require).
    Require,
    /// No TLS (legacy behavior; for the local Docker dev postgres where `ssl = off`).
    Disable,
}

impl FromStr for DbTlsMode {
    type Err = anyhow::Error;

    fn from_str(s: &str) -> Result<Self> {
        match s.trim().to_ascii_lowercase().as_str() {
            "require" | "verify-ca" | "verify-full" | "on" | "yes" | "true" => {
                Ok(DbTlsMode::Require)
            }
            "disable" | "no" | "false" | "off" => Ok(DbTlsMode::Disable),
            other => Err(anyhow!(
                "CORE_DB_TLS must be one of: require | disable  (got {other:?})"
            )),
        }
    }
}

/// Resolve the TLS mode from the `CORE_DB_TLS` env var, defaulting to [`DbTlsMode::Require`].
///
/// Defaulting to `Require` means a production / RDS deployment is encrypted by default.
/// Local-dev users who point at the no-SSL Docker container opt out with
/// `CORE_DB_TLS=disable`.
pub fn tls_mode_from_env() -> DbTlsMode {
    match std::env::var("CORE_DB_TLS") {
        Ok(v) => v.parse().unwrap_or(DbTlsMode::Require),
        Err(_) => DbTlsMode::Require,
    }
}

/// A connection pool whose connector is either TLS (rustls) or `NoTls`.
#[derive(Clone)]
pub enum DbPool {
    Tls(Pool<PostgresConnectionManager<tokio_postgres_rustls::MakeRustlsConnect>>),
    NoTls(Pool<PostgresConnectionManager<NoTls>>),
}

/// A checked-out connection from a [`DbPool`].
///
/// Derefs to [`tokio_postgres::Client`], so it is a drop-in replacement for a raw
/// `bb8::PooledConnection<...>` in store and bin code.
pub enum DbConnection<'a> {
    Tls(PooledConnection<'a, PostgresConnectionManager<tokio_postgres_rustls::MakeRustlsConnect>>),
    NoTls(PooledConnection<'a, PostgresConnectionManager<NoTls>>),
}

impl Deref for DbConnection<'_> {
    type Target = Client;

    fn deref(&self) -> &Client {
        match self {
            DbConnection::Tls(c) => c.deref(),
            DbConnection::NoTls(c) => c.deref(),
        }
    }
}

impl DerefMut for DbConnection<'_> {
    fn deref_mut(&mut self) -> &mut Client {
        match self {
            DbConnection::Tls(c) => c.deref_mut(),
            DbConnection::NoTls(c) => c.deref_mut(),
        }
    }
}

impl DbPool {
    /// Maximum connections per pool. Matches the historical `max_size(16)` used by
    /// both stores.
    pub const MAX_SIZE: u32 = 16;

    /// Build a pool for `db_uri`, selecting the connector from `CORE_DB_TLS`
    /// (default `require`).
    pub async fn new(db_uri: &str) -> Result<Self> {
        Self::with_tls(db_uri, tls_mode_from_env()).await
    }

    /// Build a pool with an explicit TLS mode.
    pub async fn with_tls(db_uri: &str, mode: DbTlsMode) -> Result<Self> {
        match mode {
            DbTlsMode::Require => {
                let tls = make_rustls_connector();
                let manager = PostgresConnectionManager::new_from_stringlike(db_uri, tls)?;
                let pool = Pool::builder()
                    .max_size(Self::MAX_SIZE)
                    .build(manager)
                    .await?;
                Ok(DbPool::Tls(pool))
            }
            DbTlsMode::Disable => {
                let manager = PostgresConnectionManager::new_from_stringlike(db_uri, NoTls)?;
                let pool = Pool::builder()
                    .max_size(Self::MAX_SIZE)
                    .build(manager)
                    .await?;
                Ok(DbPool::NoTls(pool))
            }
        }
    }

    /// Check out a connection. The returned [`DbConnection`] derefs to
    /// [`tokio_postgres::Client`].
    pub async fn get(&self) -> Result<DbConnection<'_>> {
        match self {
            DbPool::Tls(p) => Ok(DbConnection::Tls(p.get().await?)),
            DbPool::NoTls(p) => Ok(DbConnection::NoTls(p.get().await?)),
        }
    }

    /// Ask the server to cancel the query in flight on `conn`'s connection,
    /// over the pool's TLS mode (#137: the cancel request rides its own
    /// connection; the connector is a cheap per-call config object, matching
    /// [`DbPool::with_tls`]). Errors are deliberately tokio-postgres's — the
    /// only caller logs-and-discards.
    async fn cancel_inflight_query(
        &self,
        conn: &DbConnection<'_>,
    ) -> std::result::Result<(), tokio_postgres::Error> {
        match self {
            DbPool::Tls(_) => {
                conn.cancel_token()
                    .cancel_query(make_rustls_connector())
                    .await
            }
            DbPool::NoTls(_) => conn.cancel_token().cancel_query(NoTls).await,
        }
    }
}

/// Readiness probe for a database pool: a real `SELECT 1` under a timeout,
/// shared by the `/ready` endpoints of core-api and oauth (D3 #15).
/// Returns `Err("database")` on any failure — connection error, query error,
/// or timeout alike — so callers can report a failed-dependency list without
/// leaking error details into unauthenticated probe responses.
///
/// Timeout hygiene (#137): dropping a query future mid-flight would return
/// the connection to the bb8 pool with unread protocol state — the next
/// checkout can hit a protocol error. Per tokio-postgres's documented
/// timeout pattern, the timeout path instead CANCELS the server-side query
/// and then drives the original future to completion: once the cancel is
/// processed the query resolves (with an error) and the connection sits at
/// a clean ReadyForQuery boundary before it goes back to the pool. Both
/// follow-up stages carry the same deadline as the probe itself — a server
/// too unresponsive to answer the cancel within the budget leaves the
/// connection dropped mid-query. Residual safety net: bb8's
/// `test_on_check_out` DEFAULTS TO TRUE (bb8 0.8.6, api.rs Builder) and
/// bb8-postgres's `is_valid` runs a real `simple_query("")` round-trip, so
/// a connection that did go back poisoned would be caught and replaced at
/// its next checkout — this fix exists to avoid exactly that
/// discard-and-reconnect churn during the moments the database is already
/// struggling. `test_on_check_out` is deliberately left ON for that
/// backstop (the spec's "consider" item, resolved).
pub async fn db_ready(
    pool: &DbPool,
    timeout: Duration,
    service: &'static str,
) -> Result<(), &'static str> {
    // #134: every probe emits duration + outcome, service-tagged.
    let started = std::time::Instant::now();
    // The checkout carries the same deadline as the query: a starved pool
    // must fail the probe promptly, not after bb8's (much longer)
    // connection timeout. A checkout timeout touches no connection, so
    // there is nothing to cancel or drive to completion on that path.
    let conn = match tokio::time::timeout(timeout, pool.get()).await {
        Ok(Ok(conn)) => conn,
        Ok(Err(error)) => {
            // The probe RESPONSE stays minimal (dependency name only), but
            // the cause belongs in the logs.
            tracing::warn!(error = %error, "readiness probe: database ping failed");
            emit_readiness_probe(service, "database", "error", started.elapsed());
            return Err("database");
        }
        Err(_) => {
            tracing::warn!("readiness probe: database checkout timed out");
            emit_readiness_probe(service, "database", "timeout", started.elapsed());
            return Err("database");
        }
    };
    let mut ping = std::pin::pin!(conn.query("SELECT 1", &[]));
    match tokio::time::timeout(timeout, &mut ping).await {
        Ok(Ok(_)) => {
            emit_readiness_probe(service, "database", "ok", started.elapsed());
            Ok(())
        }
        Ok(Err(error)) => {
            tracing::warn!(error = %error, "readiness probe: database ping failed");
            emit_readiness_probe(service, "database", "error", started.elapsed());
            Err("database")
        }
        Err(_) => {
            tracing::warn!("readiness probe: database ping timed out");
            // Emitted BEFORE the #137 cleanup stages on purpose: the
            // duration metric tracks probe slowness, and the cancel +
            // drive-to-completion budgets (up to 2x the deadline) are
            // connection hygiene, not probe time.
            emit_readiness_probe(service, "database", "timeout", started.elapsed());
            // Cancel the server-side query first (it rides its own
            // connection to the database, hence its own deadline).
            let _ = tokio::time::timeout(timeout, pool.cancel_inflight_query(&conn)).await;
            // Drive the original query to completion so the connection
            // returns to the pool at a protocol boundary, not mid-query.
            let _ = tokio::time::timeout(timeout, &mut ping).await;
            Err("database")
        }
    }
}

/// Build a rustls TLS connector configured for `sslmode=require` semantics:
/// the connection is **encrypted** but the server certificate is **not verified**.
///
/// This matches `rejectUnauthorized: false` in the Node services (front + connectors),
/// so TLS behavior is consistent across all three runtimes. Only acceptable because
/// we control both endpoints (app → RDS, in-VPC); do NOT use this to connect to a
/// database over an untrusted network.
fn make_rustls_connector() -> tokio_postgres_rustls::MakeRustlsConnect {
    let config = rustls::ClientConfig::builder()
        .dangerous()
        .with_custom_certificate_verifier(Arc::new(NoVerifier))
        .with_no_client_auth();
    tokio_postgres_rustls::MakeRustlsConnect::new(config)
}

/// Resolve a required database DSN from an env-var lookup result, failing loudly
/// when it is missing or empty.
///
/// `core` schema initialization (`bin/init_db.rs`) historically treated a missing
/// `CORE_DATABASE_URI` / `OAUTH_DATABASE_URI` as a silent no-op (a `print!` without
/// even a newline, exit 0) — so a misconfigured migration task reported success while
/// initializing nothing. Callers must not repeat that: pass `std::env::var(NAME).ok()`
/// through this helper so absence fails the process with a visible error.
pub fn require_database_uri(name: &str, value: Option<String>) -> Result<String> {
    match value {
        Some(v) if !v.trim().is_empty() => Ok(v),
        _ => Err(anyhow!(
            "{name} is required to initialize the database schema (missing or empty)"
        )),
    }
}

#[cfg(test)]
mod tests {
    use super::require_database_uri;

    #[test]
    fn test_require_database_uri_accepts_present_value() {
        match require_database_uri("CORE_DATABASE_URI", Some("postgres://h/db".to_string())) {
            Ok(uri) => assert_eq!(uri, "postgres://h/db"),
            Err(err) => panic!("expected a resolved URI, got error: {err}"),
        }
    }

    #[test]
    fn test_require_database_uri_rejects_missing() {
        let err = match require_database_uri("CORE_DATABASE_URI", None) {
            Ok(uri) => panic!("expected an error for a missing value, got: {uri}"),
            Err(err) => err,
        };
        assert!(
            err.to_string().contains("CORE_DATABASE_URI"),
            "error must name the missing variable, got: {err}"
        );
    }

    #[test]
    fn test_require_database_uri_rejects_empty_and_whitespace() {
        assert!(require_database_uri("OAUTH_DATABASE_URI", Some(String::new())).is_err());
        assert!(require_database_uri("OAUTH_DATABASE_URI", Some("   ".to_string())).is_err());
    }
}

/// A no-op certificate verifier that accepts any server certificate (sslmode=require).
#[derive(Debug)]
struct NoVerifier;

impl rustls::client::danger::ServerCertVerifier for NoVerifier {
    fn verify_server_cert(
        &self,
        _end_entity: &rustls::pki_types::CertificateDer<'_>,
        _intermediates: &[rustls::pki_types::CertificateDer<'_>],
        _server_name: &rustls::pki_types::ServerName<'_>,
        _ocsp_response: &[u8],
        _now: rustls::pki_types::UnixTime,
    ) -> std::result::Result<rustls::client::danger::ServerCertVerified, rustls::Error> {
        Ok(rustls::client::danger::ServerCertVerified::assertion())
    }

    fn verify_tls12_signature(
        &self,
        _message: &[u8],
        _cert: &rustls::pki_types::CertificateDer<'_>,
        _dss: &rustls::DigitallySignedStruct,
    ) -> std::result::Result<rustls::client::danger::HandshakeSignatureValid, rustls::Error> {
        Ok(rustls::client::danger::HandshakeSignatureValid::assertion())
    }

    fn verify_tls13_signature(
        &self,
        _message: &[u8],
        _cert: &rustls::pki_types::CertificateDer<'_>,
        _dss: &rustls::DigitallySignedStruct,
    ) -> std::result::Result<rustls::client::danger::HandshakeSignatureValid, rustls::Error> {
        Ok(rustls::client::danger::HandshakeSignatureValid::assertion())
    }

    fn supported_verify_schemes(&self) -> Vec<rustls::SignatureScheme> {
        rustls::crypto::ring::default_provider()
            .signature_verification_algorithms
            .supported_schemes()
    }
}

#[cfg(test)]
mod db_ready_tests {
    use super::{db_ready, DbPool, DbTlsMode};
    use std::time::{Duration, Instant};
    use tracing_subscriber::prelude::*;

    /// A "database" that accepts TCP connections and then never speaks the
    /// postgres protocol: the pool checkout, the server-side cancel, and the
    /// driven-to-completion query all stall against it. db_ready must still
    /// return its failure within a small multiple of the probe deadline —
    /// #137's cancel + drive-to-completion stages each carry their own
    /// deadline, so an unresponsive server cannot stretch the probe into an
    /// unbounded hang.
    #[tokio::test]
    async fn test_db_ready_returns_promptly_against_a_silent_server() {
        let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
        let port = listener.local_addr().unwrap().port();
        tokio::spawn(async move {
            loop {
                if listener.accept().await.is_err() {
                    return;
                }
            }
        });

        let uri = format!("postgresql://probe@127.0.0.1:{port}/probe");
        let pool = DbPool::with_tls(&uri, DbTlsMode::Disable)
            .await
            .expect("pool builds lazily against a silent server");

        let deadline = Duration::from_millis(100);
        let started = Instant::now();
        let result = db_ready(&pool, deadline, "core").await;

        assert_eq!(result, Err("database"));
        // Three staged budgets (probe + cancel + completion) plus slack.
        assert!(started.elapsed() < Duration::from_secs(2));
    }

    /// A minimal recording layer: captures every event's name + fields, so
    /// the #134 emission is asserted end-to-end through the real tracing
    /// pipeline (not by re-implementing the emitter in the test).
    #[derive(Default, Clone)]
    struct RecordingLayer(std::sync::Arc<std::sync::Mutex<Vec<String>>>);

    struct FieldRecorder(String);
    impl tracing::field::Visit for FieldRecorder {
        fn record_str(&mut self, field: &tracing::field::Field, value: &str) {
            self.0.push_str(&format!(" {}={}", field.name(), value));
        }
        fn record_u64(&mut self, field: &tracing::field::Field, value: u64) {
            self.0.push_str(&format!(" {}={}", field.name(), value));
        }
        fn record_i64(&mut self, field: &tracing::field::Field, value: i64) {
            self.0.push_str(&format!(" {}={}", field.name(), value));
        }
        fn record_debug(&mut self, field: &tracing::field::Field, value: &dyn std::fmt::Debug) {
            self.0.push_str(&format!(" {}={:?}", field.name(), value));
        }
    }

    impl<S: tracing::Subscriber> tracing_subscriber::Layer<S> for RecordingLayer {
        fn on_event(
            &self,
            event: &tracing::Event<'_>,
            _ctx: tracing_subscriber::layer::Context<'_, S>,
        ) {
            let mut recorder = FieldRecorder(String::new());
            event.record(&mut recorder);
            self.0
                .lock()
                .unwrap()
                .push(format!("{}|{}", event.metadata().name(), recorder.0));
        }
    }

    /// #134: the timeout probe emits its readiness_probe event with the
    /// service tag, the dependency, the outcome, and a duration.
    #[tokio::test]
    async fn test_db_ready_emits_probe_event_with_outcome_and_service() {
        let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
        let port = listener.local_addr().unwrap().port();
        tokio::spawn(async move {
            loop {
                if listener.accept().await.is_err() {
                    return;
                }
            }
        });

        let uri = format!("postgresql://probe@127.0.0.1:{port}/probe");
        let pool = DbPool::with_tls(&uri, DbTlsMode::Disable)
            .await
            .expect("pool builds lazily against a silent server");

        let layer = RecordingLayer::default();
        let subscriber = tracing_subscriber::registry().with(layer.clone());
        // set_global_default — NOT set_default: the thread-local form does
        // not rebuild tracing's process-global callsite-interest cache, so
        // sibling tests that already evaluated these callsites against the
        // no-op dispatch leave info-level events short-circuited (an
        // empirically 5-in-6 flake). The global form rebuilds and is
        // claimed by exactly ONE test in the suite — this one — so the
        // claim failing means a second global-setting test appeared.
        tracing::subscriber::set_global_default(subscriber)
            .expect("the emission test owns the suite's only global subscriber");

        let result = db_ready(&pool, Duration::from_millis(100), "oauth").await;
        assert_eq!(result, Err("database"));

        let events = layer.0.lock().unwrap().join("\n");
        assert!(
            events.contains("readiness_probe"),
            "expected a readiness_probe event, got: {events}"
        );
        assert!(events.contains("service=oauth"));
        assert!(events.contains("dependency=database"));
        assert!(events.contains("outcome=timeout"));
        assert!(events.contains("duration_ms="));
    }
}
