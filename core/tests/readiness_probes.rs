//! Emission-seam test for the #135 reporting-only readiness probes.
//!
//! Lives in `tests/` ON PURPOSE: an integration test runs in its own
//! process, so claiming `set_global_default` here cannot conflict with
//! `db_ready_tests`' claim in the lib's unit-test process. (The Batch-4
//! lesson: the thread-local `set_default` does not rebuild tracing's
//! process-global callsite-interest cache — the global form is the only
//! deterministic one, and it is claimable once per process.)

use std::time::Duration;
use tracing_subscriber::prelude::*;

use uday::cache::redis_ready;
use uday::data_sources::qdrant::qdrant_ready;
use uday::search_stores::search_store::elasticsearch_ready;

/// A minimal recording layer: captures every event's name + fields, so the
/// #134/#135 emissions are asserted end-to-end through the real tracing
/// pipeline (same shape as `db_ready_tests`' recorder, which is private to
/// the lib's unit-test process).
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

/// One readiness_probe event with the given service/dependency/outcome
/// triple (plus a duration) exists in the recording. The emitted event's
/// callsite name is `event`; the `readiness_probe` string rides the
/// `message` field.
fn has_probe_event(events: &[String], service: &str, dependency: &str, outcome: &str) -> bool {
    events.iter().any(|event| {
        event.contains("message=readiness_probe")
            && event.contains(&format!("service={service}"))
            && event.contains(&format!("dependency={dependency}"))
            && event.contains(&format!("outcome={outcome}"))
            && event.contains("duration_ms=")
    })
}

/// A server that accepts connections, HOLDS them open, and never speaks —
/// every protocol handshake stalls against it, exercising each probe's
/// timeout arm. (The socket must be held: dropping an accepted connection
/// makes the client's next I/O error out instantly — the error arm, not
/// the timeout arm the silent-server scenario is about.)
async fn silent_listener() -> u16 {
    let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
    let port = listener.local_addr().unwrap().port();
    tokio::spawn(async move {
        use tokio::io::AsyncReadExt;
        loop {
            let Ok((mut socket, _)) = listener.accept().await else {
                return;
            };
            tokio::spawn(async move {
                let mut buf = [0u8; 1024];
                loop {
                    match socket.read(&mut buf).await {
                        Ok(0) | Err(_) => return,
                        Ok(_) => {}
                    }
                }
            });
        }
    });
    port
}

/// The reporting probes emit dependency-tagged `readiness_probe` events on
/// their failure arms, classify timeout vs error, and stay SILENT when the
/// dependency is not configured (not-configured is not degraded — the
/// trend tables must not grow phantom rows for it).
#[tokio::test]
async fn test_reporting_probes_emit_and_skip_silently() {
    let redis_port = silent_listener().await;
    let es_port = silent_listener().await;
    let qdrant_port = silent_listener().await;
    let qdrant_client = qdrant_client::Qdrant::new(qdrant_client::config::QdrantConfig::from_url(
        &format!("http://127.0.0.1:{qdrant_port}"),
    ))
    .expect("client constructs without I/O");

    let layer = RecordingLayer::default();
    let subscriber = tracing_subscriber::registry().with(layer.clone());
    tracing::subscriber::set_global_default(subscriber)
        .expect("this test file's process owns the global subscriber");

    let deadline = Duration::from_millis(100);
    let redis_uri = format!("redis://127.0.0.1:{redis_port}");
    let es_url = format!("https://127.0.0.1:{es_port}");

    // Timeout arms: silent servers, exactly as the /ready handlers invoke
    // them (core runs the three concurrently).
    let (redis, elasticsearch, qdrant) = tokio::join!(
        redis_ready(Some(&redis_uri), deadline, "core"),
        elasticsearch_ready(Some(&es_url), Some("u"), Some("p"), deadline, "core"),
        qdrant_ready(&qdrant_client, deadline, "core"),
    );
    assert_eq!(redis, Err("redis"));
    assert_eq!(elasticsearch, Err("elasticsearch"));
    assert_eq!(qdrant, Err("qdrant"));

    // Error arms: malformed inputs fail fast (constructor), not by timeout.
    assert_eq!(
        redis_ready(Some("not-a-redis-uri"), deadline, "oauth").await,
        Err("redis")
    );
    assert_eq!(
        elasticsearch_ready(Some("not a url"), Some("u"), Some("p"), deadline, "oauth").await,
        Err("elasticsearch")
    );
    // Qdrant's error arm needs a refused connection (its client takes a
    // prebuilt client, not a parseable string): bind, note the port, close.
    let refused_listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
    let refused_port = refused_listener.local_addr().unwrap().port();
    drop(refused_listener);
    let refused_qdrant_client = qdrant_client::Qdrant::new(
        qdrant_client::config::QdrantConfig::from_url(&format!("http://127.0.0.1:{refused_port}")),
    )
    .expect("client constructs without I/O");
    assert_eq!(
        qdrant_ready(&refused_qdrant_client, deadline, "core").await,
        Err("qdrant")
    );

    let events = layer.0.lock().unwrap().clone();
    assert!(
        has_probe_event(&events, "core", "redis", "timeout"),
        "missing core redis timeout emission in: {events:?}"
    );
    assert!(
        has_probe_event(&events, "core", "elasticsearch", "timeout"),
        "missing core elasticsearch timeout emission in: {events:?}"
    );
    assert!(
        has_probe_event(&events, "core", "qdrant", "timeout"),
        "missing core qdrant timeout emission in: {events:?}"
    );
    assert!(
        has_probe_event(&events, "oauth", "redis", "error"),
        "missing oauth redis error emission in: {events:?}"
    );
    assert!(
        has_probe_event(&events, "oauth", "elasticsearch", "error"),
        "missing oauth elasticsearch error emission in: {events:?}"
    );
    assert!(
        has_probe_event(&events, "core", "qdrant", "error"),
        "missing core qdrant error emission in: {events:?}"
    );

    // Not-configured ⇒ skip with NO new emission.
    let events_before_skip = layer.0.lock().unwrap().len();
    assert_eq!(redis_ready(None, deadline, "core").await, Ok(()));
    assert_eq!(
        elasticsearch_ready(Some("https://es"), None, Some("p"), deadline, "core").await,
        Ok(())
    );
    assert_eq!(
        elasticsearch_ready(None, Some("u"), Some("p"), deadline, "oauth").await,
        Ok(())
    );
    assert_eq!(
        layer.0.lock().unwrap().len(),
        events_before_skip,
        "a not-configured dependency must not emit"
    );
}
