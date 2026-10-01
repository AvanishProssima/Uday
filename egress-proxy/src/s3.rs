use crate::policy::Policy;
use anyhow::{anyhow, Context, Result};
use aws_config::retry::RetryConfig;
use aws_config::{BehaviorVersion, Region};
use aws_sdk_s3::config::ProvideCredentials;
use aws_sdk_s3::config::SharedCredentialsProvider;
use aws_sdk_s3::error::DisplayErrorContext;
use aws_sdk_s3::error::SdkError;
use aws_sdk_s3::operation::get_object::GetObjectError;
use moka::future::Cache;
use moka::Expiry;
use std::time::{Duration, Instant};
use tracing::warn;

const DEFAULT_NEGATIVE_CACHE_TTL_SECONDS: u64 = 10;
// Parity with the GCS provider's single-shot reqwest client: one attempt,
// bounded end-to-end, errors fail closed (the next connection re-fetches).
const FETCH_TIMEOUT_SECONDS: u64 = 5;

#[derive(Clone)]
pub struct S3PolicyProvider {
    bucket: String,
    client: aws_sdk_s3::Client,
    credentials_provider: Option<SharedCredentialsProvider>,
    cache: Cache<String, CacheEntry>,
}

#[derive(Clone)]
enum CacheEntry {
    Found(Policy),
    Missing,
}

#[derive(Clone)]
struct CacheExpiry {
    positive_ttl: Duration,
    negative_ttl: Duration,
}

impl S3PolicyProvider {
    // Credentials resolve from the ambient AWS chain: the ECS task role in
    // production (Fargate's container-credentials endpoint), explicit env
    // credentials in tests. Nothing here embeds cloud-specific material.
    pub async fn new(
        bucket: String,
        positive_ttl: Duration,
        region: Option<String>,
        endpoint: Option<String>,
    ) -> Result<Self> {
        let cache = Cache::builder()
            .max_capacity(10_000)
            .expire_after(CacheExpiry {
                positive_ttl,
                negative_ttl: Duration::from_secs(DEFAULT_NEGATIVE_CACHE_TTL_SECONDS),
            })
            .build();

        let mut sdk_defaults = aws_config::defaults(BehaviorVersion::latest())
            // Single-shot like the old reqwest client: an S3 blip denies the
            // connection it is on (fail closed); the next connection re-fetches.
            .retry_config(RetryConfig::disabled());
        if let Some(region) = region.as_deref() {
            sdk_defaults = sdk_defaults.region(Region::new(region.to_owned()));
        }
        let sdk_config = sdk_defaults.load().await;
        let credentials_provider = sdk_config.credentials_provider();

        let mut s3_config = aws_sdk_s3::config::Builder::from(&sdk_config);
        if let Some(endpoint) = endpoint.as_deref() {
            // Hermetic test escape (EGRESS_PROXY_S3_ENDPOINT): a custom
            // endpoint implies path-style addressing so the mock needs no DNS.
            s3_config = s3_config.endpoint_url(endpoint).force_path_style(true);
        }

        Ok(Self {
            bucket,
            client: aws_sdk_s3::Client::from_conf(s3_config.build()),
            credentials_provider,
            cache,
        })
    }

    pub async fn invalidate(&self, cache_key: &str) {
        self.cache.invalidate(cache_key).await;
    }

    // Workspace policy lives at `w/{wId}/sandbox-egress-policy.json`. During the layout
    // migration we fall back to the legacy `workspaces/{wId}.json` path when
    // the new object is absent (not on errors: those stay fail-closed).
    // TODO(2026-08-15 EGRESS_RELAYOUT): drop the legacy fallback once the
    // backfill has run and legacy objects are deleted.
    pub async fn get_workspace_policy(&self, w_id: &str) -> Result<Option<Policy>> {
        let current = self
            .get_policy(
                &format!("w2:{w_id}"),
                &format!("w/{w_id}/sandbox-egress-policy.json"),
            )
            .await?;

        if current.is_some() {
            return Ok(current);
        }

        self.get_policy(&format!("w:{w_id}"), &format!("workspaces/{w_id}.json"))
            .await
    }

    // Legacy per-sandbox policy, keyed by the ephemeral provider id. Still
    // read (unioned with the owner policy) so in-flight approvals from before
    // the layout migration keep working until those sandboxes age out.
    // TODO(2026-08-15 EGRESS_RELAYOUT): drop once pre-migration sandboxes are
    // gone.
    pub async fn get_sandbox_policy(&self, sb_id: &str) -> Result<Option<Policy>> {
        self.get_policy(&format!("s:{sb_id}"), &format!("sandboxes/{sb_id}.json"))
            .await
    }

    // Owner policy: the stable per-owner allowlist at
    // `w/{wId}/sandboxes/{ownerId}.json`, where ownerId is a conversation sId
    // (conversation sandboxes) or a space sId (pod sandboxes). Survives
    // sandbox destroy/recreate cycles.
    pub async fn get_owner_policy(&self, w_id: &str, owner_id: &str) -> Result<Option<Policy>> {
        self.get_policy(
            &format!("o:{w_id}:{owner_id}"),
            &format!("w/{w_id}/sandboxes/{owner_id}.json"),
        )
        .await
    }

    // A domain is allowed if ANY of the workspace, owner, or legacy sandbox
    // policies allows it. Every lookup fails closed: an S3 error never grants.
    pub async fn evaluate(
        &self,
        w_id: Option<&str>,
        owner_id: Option<&str>,
        sb_id: &str,
        domain: &str,
    ) -> bool {
        let workspace_allows = match w_id {
            Some(workspace_id) => match self.get_workspace_policy(workspace_id).await {
                Ok(Some(policy)) => policy.allows(domain),
                Ok(None) => false,
                Err(error) => {
                    warn!(error = %error, w_id = workspace_id, "workspace policy lookup failed");
                    false
                }
            },
            None => false,
        };

        if workspace_allows {
            return true;
        }

        // The owner path needs both ids; tokens minted before the layout
        // migration carry no ownerId and skip straight to the legacy file.
        let owner_allows = match (w_id, owner_id) {
            (Some(w_id), Some(owner_id)) => match self.get_owner_policy(w_id, owner_id).await {
                Ok(Some(policy)) => policy.allows(domain),
                Ok(None) => false,
                Err(error) => {
                    warn!(error = %error, w_id, owner_id, "owner policy lookup failed");
                    false
                }
            },
            _ => false,
        };

        if owner_allows {
            return true;
        }

        match self.get_sandbox_policy(sb_id).await {
            Ok(Some(policy)) => policy.allows(domain),
            Ok(None) => false,
            Err(error) => {
                warn!(error = %error, sb_id, "sandbox policy lookup failed");
                false
            }
        }
    }

    async fn get_policy(&self, cache_key: &str, object_name: &str) -> Result<Option<Policy>> {
        if let Some(entry) = self.cache.get(cache_key).await {
            return Ok(entry.into_policy());
        }

        let policy = self.fetch_policy(object_name).await?;
        let cache_entry = match policy {
            Some(policy) => CacheEntry::Found(policy),
            None => CacheEntry::Missing,
        };

        self.cache
            .insert(cache_key.to_string(), cache_entry.clone())
            .await;

        Ok(cache_entry.into_policy())
    }

    async fn fetch_policy(&self, object_name: &str) -> Result<Option<Policy>> {
        let send = self
            .client
            .get_object()
            .bucket(&self.bucket)
            .key(object_name)
            .send();

        let output =
            match tokio::time::timeout(Duration::from_secs(FETCH_TIMEOUT_SECONDS), send).await {
                Err(_) => {
                    return Err(anyhow!(
                        "S3 policy fetch timed out after {FETCH_TIMEOUT_SECONDS}s"
                    ))
                }
                Ok(Err(error)) if is_no_such_key(&error) => return Ok(None),
                Ok(Err(error)) => {
                    return Err(anyhow!(
                        "S3 policy fetch failed: {}",
                        DisplayErrorContext(&error)
                    ))
                }
                Ok(Ok(output)) => output,
            };

        let bytes = tokio::time::timeout(
            Duration::from_secs(FETCH_TIMEOUT_SECONDS),
            output.body.collect(),
        )
        .await
        .map_err(|_| anyhow!("timed out reading S3 policy object body"))?
        .context("failed to read S3 policy object body")?
        .into_bytes();

        let policy = serde_json::from_slice::<Policy>(&bytes)
            .context("failed to deserialize S3 policy object")?;
        Ok(Some(policy))
    }

    // pub(crate): the health server's /ready probe (D3 #15) exercises
    // credential-chain resolution as the proxy's readiness dependency.
    pub(crate) async fn resolve_credentials(&self) -> Result<()> {
        let provider = self
            .credentials_provider
            .as_ref()
            .ok_or_else(|| anyhow!("no S3 credentials provider configured"))?;

        provider
            .provide_credentials()
            .await
            .context("failed to resolve S3 credentials")?;

        Ok(())
    }
}

fn is_no_such_key(error: &SdkError<GetObjectError>) -> bool {
    error
        .as_service_error()
        .is_some_and(GetObjectError::is_no_such_key)
}

impl CacheEntry {
    fn into_policy(self) -> Option<Policy> {
        match self {
            Self::Found(policy) => Some(policy),
            Self::Missing => None,
        }
    }
}

impl Expiry<String, CacheEntry> for CacheExpiry {
    fn expire_after_create(
        &self,
        _key: &String,
        value: &CacheEntry,
        _created_at: Instant,
    ) -> Option<Duration> {
        Some(self.ttl_for(value))
    }

    fn expire_after_read(
        &self,
        _key: &String,
        _value: &CacheEntry,
        _read_at: Instant,
        duration_until_expiry: Option<Duration>,
        _last_modified_at: Instant,
    ) -> Option<Duration> {
        duration_until_expiry
    }

    fn expire_after_update(
        &self,
        _key: &String,
        value: &CacheEntry,
        _updated_at: Instant,
        _duration_until_expiry: Option<Duration>,
    ) -> Option<Duration> {
        Some(self.ttl_for(value))
    }
}

impl CacheExpiry {
    fn ttl_for(&self, value: &CacheEntry) -> Duration {
        match value {
            CacheEntry::Found(_) => self.positive_ttl,
            CacheEntry::Missing => self.negative_ttl,
        }
    }
}
