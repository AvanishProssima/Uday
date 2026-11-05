use anyhow::Result;
use async_std::path::PathBuf;
use axum::{Extension, Json};
use http::Response;
use hyper::StatusCode;
use serde::{Deserialize, Serialize};
use serde_json::Value;
use sqids::Sqids;
use std::sync::atomic::{AtomicBool, Ordering};
use std::time::Duration;
use std::{io::Write, sync::Arc};
use tower_http::trace::{MakeSpan, OnResponse};
use tracing::error;
use uuid::Uuid;

#[derive(Debug)]
pub struct ParseError(&'static str);

impl ParseError {
    pub fn with_message(message: &'static str) -> Self {
        Self(message)
    }

    pub fn new() -> Self {
        Self::with_message("parse failed.")
    }
}

impl std::fmt::Display for ParseError {
    fn fmt(&self, f: &mut std::fmt::Formatter) -> std::fmt::Result {
        write!(f, "{}", self.0)
    }
}

impl std::error::Error for ParseError {
    fn description(&self) -> &str {
        self.0
    }
}

pub async fn init_check() -> Result<PathBuf> {
    let current_dir = tokio::task::spawn_blocking(|| match std::env::var("UDAY_DIR") {
        Ok(uday_dir) => PathBuf::from(shellexpand::tilde(&uday_dir).into_owned()),
        Err(_) => PathBuf::from(std::env::current_dir().unwrap()),
    })
    .await?;

    let index_path = current_dir.join("index.uday");
    if !index_path.exists().await {
        Err(anyhow::anyhow!(
            "Not a Uday directory (index.uday not found in {})",
            current_dir.display()
        ))?
    }

    let store_path = current_dir.join("store.sqlite");
    if !store_path.exists().await {
        Err(anyhow::anyhow!(
            "Not a Uday directory (store.sqlite not found in {})",
            current_dir.display()
        ))?
    }

    Ok(current_dir)
}

pub fn new_id() -> String {
    let s = Uuid::new_v4();
    let mut hasher = blake3::Hasher::new();
    hasher.update(s.as_bytes());
    format!("{}", hasher.finalize().to_hex())
}

pub fn now() -> u64 {
    std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .unwrap()
        .as_millis() as u64
}

pub fn now_secs() -> u64 {
    std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .unwrap()
        .as_secs() as u64
}

pub fn info(msg: &str) {
    println!("{} {}", "[i]", msg);
}

pub fn action(msg: &str) {
    println!("{} {}", "[·]", msg);
}

pub fn error(msg: &str) {
    println!("{} {}", "[!]", msg);
}

pub fn done(msg: &str) {
    println!("{} {}", "[✓]", msg);
}

pub fn confirm(msg: &str) -> Result<bool> {
    print!("{} {} Confirm ([y]/n) ? ", "[?]", msg);
    std::io::stdout().flush()?;

    let mut input = String::new();
    std::io::stdin().read_line(&mut input)?;

    if input.trim().len() > 0 && input.trim() != "y" {
        Ok(false)
    } else {
        Ok(true)
    }
}

#[derive(Serialize, Deserialize)]
pub struct APIError {
    pub code: String,
    pub message: String,
}

#[derive(Serialize, Deserialize)]
pub struct APIResponse {
    pub error: Option<APIError>,
    pub response: Option<Value>,
}

pub fn error_response(
    status: StatusCode,
    code: &str,
    message: &str,
    e: Option<anyhow::Error>,
) -> (StatusCode, Json<APIResponse>) {
    error!(
        error_code = code,
        error_message = message,
        error = ?e,
        "API error"
    );
    (
        status,
        Json(APIResponse {
            error: Some(APIError {
                code: code.to_string(),
                message: match e {
                    Some(err) => format!("{} (error: {:?})", message, err),
                    None => message.to_string(),
                },
            }),
            response: None,
        }),
    )
}

/// Core requests span creation.
#[derive(Debug, Clone)]
pub struct CoreRequestMakeSpan {}

impl CoreRequestMakeSpan {
    pub fn new() -> Self {
        Self {}
    }
}

impl Default for CoreRequestMakeSpan {
    fn default() -> Self {
        Self::new()
    }
}

impl<B> MakeSpan<B> for CoreRequestMakeSpan {
    fn make_span(&mut self, request: &http::Request<B>) -> tracing::Span {
        tracing::span!(
            tracing::Level::INFO,
            "core request",
            method = %request.method(),
            uri = %request.uri(),
            request_span_id = new_id()[0..12].to_string(),
            uday_client_name = request.extensions()
            .get::<Extension<Arc<String>>>()
            .map(|ext| ext.as_ref().as_str())
            .unwrap_or("unknown"),
            uday_caller = request.headers()
                .get("x-uday-caller")
                .and_then(|v| v.to_str().ok())
                .unwrap_or("unknown")
        )
    }
}

/// Core requests response tracing.
#[derive(Debug, Clone)]
pub struct CoreRequestOnResponse {}

impl CoreRequestOnResponse {
    pub fn new() -> Self {
        Self {}
    }
}

impl Default for CoreRequestOnResponse {
    fn default() -> Self {
        Self::new()
    }
}

impl<B> OnResponse<B> for CoreRequestOnResponse {
    fn on_response(self, response: &Response<B>, latency: Duration, _span: &tracing::Span) {
        let status = response.status();
        let latency_ms = latency.as_millis();
        tracing::info!(
            status = %status,
            latency = latency_ms,
            "core request response"
        );
    }
}

// sqids

// Minimum length requirement for resource string IDs to ensure sufficient encoding space.
// This value is synchronized with the frontend implementation.
const RESOURCE_S_ID_MIN_LENGTH: u8 = 10;

// WARNING: These legacy bits are part of the ID encoding scheme and must be preserved to maintain
// backwards compatibility with existing string IDs stored in the database.
// They were originally used for sharding and region information but are no longer functionally
// needed after migration to cross-region architecture.
const LEGACY_SHARD_BIT: u64 = 1;
const LEGACY_REGION_BIT: u64 = 1; // Previously indicated US region.

pub fn make_id(prefix: &str, id: u64) -> Result<String> {
    let sqids = Sqids::builder()
        .min_length(RESOURCE_S_ID_MIN_LENGTH)
        .build()?;
    let id = sqids.encode(&[LEGACY_REGION_BIT, LEGACY_SHARD_BIT, id])?;
    Ok(format!("{}_{}", prefix, id))
}

pub fn parse_id(id: &str) -> Result<(String, u64)> {
    let sqids = Sqids::builder()
        .min_length(RESOURCE_S_ID_MIN_LENGTH)
        .build()?;
    let parts = id.split('_').collect::<Vec<&str>>();
    if parts.len() != 2 {
        return Err(anyhow::anyhow!("Invalid id format: {}", id));
    }

    let prefix = parts[0];
    let decoded = sqids.decode(parts[1]);

    if decoded.len() != 3 {
        return Err(anyhow::anyhow!("Invalid id decoding failed: {}", id));
    }

    Ok((prefix.to_string(), decoded[2]))
}

/// Body of a `/ready` probe (D3 #15): status plus the failed-dependency
/// list, shared by core-api and oauth. The `degraded` list (D3 follow-up
/// #135) names dependencies that failed but are REPORTING-ONLY — additive,
/// skipped when empty, and never part of the 200/503 decision.
#[derive(Serialize)]
pub struct ReadyStatus {
    pub status: &'static str,
    #[serde(skip_serializing_if = "Vec::is_empty")]
    pub failed: Vec<&'static str>,
    #[serde(skip_serializing_if = "Vec::is_empty")]
    pub degraded: Vec<&'static str>,
}

/// Structured emission for every readiness probe (D3 follow-up #134):
/// duration + outcome (`ok` | `error` | `timeout`) per dependency,
/// service-tagged. core and oauth run WITHOUT a datadog-agent sidecar
/// (D8 gave them logs-only datadog), so the sink is this stable structured
/// log line — the CloudWatch Logs Insights query in `infra/aws/README.md`
/// ("Readiness probe trends") charts it. connectors mirrors the same
/// contract through its StatsD client (it HAS the sidecar).
pub fn emit_readiness_probe(
    service: &'static str,
    dependency: &'static str,
    outcome: &'static str,
    duration: Duration,
) {
    tracing::info!(
        service,
        dependency,
        outcome,
        duration_ms = duration.as_millis() as u64,
        "readiness_probe"
    );
}

/// Process-wide drain flag (D3 follow-up #138): flipped on SIGTERM, read by
/// the `/ready` probes. Process-scoped on purpose — SIGTERM is
/// process-scoped — mirroring front-api's module-level `shutdown_signal.ts`
/// contract: once the stop window opens, the task must stop presenting
/// ready so the ALB / Cloud Map ECS-health feed stops routing to it.
static SHUTTING_DOWN: AtomicBool = AtomicBool::new(false);

/// Mark this process as shutting down (drain window open).
pub fn mark_shutting_down() {
    SHUTTING_DOWN.store(true, Ordering::SeqCst);
}

/// Whether the drain window is open — `/ready` must answer 503 when it is.
pub fn is_shutting_down() -> bool {
    SHUTTING_DOWN.load(Ordering::SeqCst)
}

/// Build the `/ready` response for the drain window (D3 follow-up #138):
/// always 503 — the task is going away regardless of dependency health, and
/// in-flight probes must not race a concurrent "ready" answer.
pub fn shutting_down_response() -> (StatusCode, Json<ReadyStatus>) {
    (
        StatusCode::SERVICE_UNAVAILABLE,
        Json(ReadyStatus {
            status: "shutting_down",
            failed: vec![],
            degraded: vec![],
        }),
    )
}

/// Build the `/ready` response from a failed-dependency list and a
/// degraded-dependency list: 200 when `failed` is empty, 503 naming what
/// failed otherwise. `degraded` (#135) is REPORTING-ONLY — it appears in
/// the body so the reporting contract is observable, but it never flips
/// the status: gating a 30s-interval health check on a dependency whose
/// failures are often transient blips would cycle healthy tasks out of
/// rotation on every blip (the front-api counterweight — one flaky
/// dependency must not take the service down with it). Promotion of a
/// dependency from `degraded` to `failed` is a per-dependency decision
/// that requires incident data, per the gating table in
/// `infra/aws/README.md` ("Readiness probe trends").
pub fn ready_response(
    failed: Vec<&'static str>,
    degraded: Vec<&'static str>,
) -> (StatusCode, Json<ReadyStatus>) {
    if failed.is_empty() {
        (
            StatusCode::OK,
            Json(ReadyStatus {
                status: "ready",
                failed,
                degraded,
            }),
        )
    } else {
        (
            StatusCode::SERVICE_UNAVAILABLE,
            Json(ReadyStatus {
                status: "unavailable",
                failed,
                degraded,
            }),
        )
    }
}

#[cfg(test)]
mod ready_response_tests {
    use super::{ready_response, shutting_down_response, ReadyStatus};
    use axum::response::Json;
    use hyper::StatusCode;

    fn encode(body: &ReadyStatus) -> serde_json::Value {
        match serde_json::to_value(body) {
            Ok(value) => value,
            Err(error) => panic!("ready body serialization failed: {error}"),
        }
    }

    #[test]
    fn test_ready_response_ok_when_nothing_failed() {
        let (status, Json(body)) = ready_response(vec![], vec![]);
        assert_eq!(status, StatusCode::OK);
        // Both lists are omitted entirely when empty (skip_serializing_if) —
        // the healthy body is byte-identical to the pre-#135 contract.
        assert_eq!(encode(&body), serde_json::json!({"status": "ready"}));
    }

    #[test]
    fn test_ready_response_unavailable_names_every_failed_dependency() {
        // Two entries on purpose: the contract names EVERY failed
        // dependency (this test is about the body shape, not current
        // gating policy — today no service gates on redis).
        let (status, Json(body)) = ready_response(vec!["database", "redis"], vec![]);
        assert_eq!(status, StatusCode::SERVICE_UNAVAILABLE);
        assert_eq!(
            encode(&body),
            serde_json::json!({
                "status": "unavailable",
                "failed": ["database", "redis"],
            })
        );
    }

    /// THE #135 gating invariant (the front-api counterweight): a degraded
    /// dependency — failed but reporting-only — must NEVER flip the status.
    /// `failed` alone decides 503.
    #[test]
    fn test_ready_response_stays_200_when_only_degraded_dependencies() {
        let (status, Json(body)) = ready_response(vec![], vec!["redis", "elasticsearch"]);
        assert_eq!(status, StatusCode::OK);
        assert_eq!(
            encode(&body),
            serde_json::json!({
                "status": "ready",
                "degraded": ["redis", "elasticsearch"],
            })
        );
    }

    #[test]
    fn test_ready_response_unavailable_lists_failed_and_degraded_separately() {
        let (status, Json(body)) = ready_response(vec!["database"], vec!["qdrant"]);
        assert_eq!(status, StatusCode::SERVICE_UNAVAILABLE);
        assert_eq!(
            encode(&body),
            serde_json::json!({
                "status": "unavailable",
                "failed": ["database"],
                "degraded": ["qdrant"],
            })
        );
    }

    #[test]
    fn test_shutting_down_response_is_503_with_status_only() {
        let (status, Json(body)) = shutting_down_response();
        assert_eq!(status, StatusCode::SERVICE_UNAVAILABLE);
        // Same shape as the front-api contract: status, no dependency list.
        assert_eq!(
            encode(&body),
            serde_json::json!({"status": "shutting_down"})
        );
    }
}
