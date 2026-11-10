use crate::policy::DefaultAllowlist;
use anyhow::{anyhow, Result};
use clap::Parser;
use std::net::SocketAddr;
use std::path::PathBuf;
use std::time::Duration;

#[derive(Debug, Clone)]
pub enum TlsConfig {
    /// The proxy terminates TLS itself (standalone deployment; the GCP shape).
    Standalone {
        cert_path: PathBuf,
        key_path: PathBuf,
    },
    /// TLS is terminated upstream at an NLB with an ACM certificate; the
    /// listener serves plaintext and MUST only be reachable from the NLB
    /// security group (the network layer, not this process, is the guard).
    NlbTerminated,
}

#[derive(Debug, Clone)]
pub struct Config {
    pub listen_addr: SocketAddr,
    pub health_addr: SocketAddr,
    pub tls: TlsConfig,
    pub jwt_secret: String,
    pub default_allowlist: Option<DefaultAllowlist>,
    pub policy_bucket: String,
    pub policy_cache_ttl: Duration,
    pub aws_region: Option<String>,
    pub s3_endpoint: Option<String>,
    pub unsafe_skip_ssrf_check: bool,
}

#[derive(Debug, Parser)]
#[command(name = "egress-proxy", about = "Uday sandbox egress proxy")]
struct RawConfig {
    #[arg(long, env = "EGRESS_PROXY_LISTEN_ADDR", default_value = "0.0.0.0:4443")]
    listen_addr: SocketAddr,

    #[arg(long, env = "EGRESS_PROXY_HEALTH_ADDR", default_value = "0.0.0.0:8080")]
    health_addr: SocketAddr,

    #[arg(long, env = "EGRESS_PROXY_TLS_MODE", default_value = "standalone")]
    tls_mode: String,

    #[arg(long, env = "EGRESS_PROXY_TLS_CERT")]
    tls_cert: Option<PathBuf>,

    #[arg(long, env = "EGRESS_PROXY_TLS_KEY")]
    tls_key: Option<PathBuf>,

    #[arg(long, env = "EGRESS_PROXY_JWT_SECRET")]
    jwt_secret: String,

    #[arg(long, env = "EGRESS_PROXY_ALLOWED_DOMAINS")]
    allowed_domains: Option<String>,

    #[arg(long, env = "EGRESS_PROXY_POLICY_BUCKET")]
    policy_bucket: String,

    #[arg(long, env = "EGRESS_PROXY_POLICY_CACHE_TTL_SECS", default_value = "60")]
    policy_cache_ttl_secs: u64,

    #[arg(long, env = "EGRESS_PROXY_AWS_REGION")]
    aws_region: Option<String>,

    // Hermetic test escape: a custom endpoint (localstack-style S3 mock)
    // implies path-style addressing and no retries, mirroring the shape of
    // the old GOOGLE_CLOUD_ACCESS_TOKEN bypass.
    #[arg(long, env = "EGRESS_PROXY_S3_ENDPOINT")]
    s3_endpoint: Option<String>,

    #[arg(long, env = "EGRESS_PROXY_ENV", default_value = "production")]
    environment: String,

    #[arg(long, env = "EGRESS_PROXY_UNSAFE_SKIP_SSRF_CHECK")]
    unsafe_skip_ssrf_check: Option<String>,
}

impl Config {
    pub fn from_env() -> Result<Self> {
        Self::try_from(RawConfig::parse())
    }
}

impl TryFrom<RawConfig> for Config {
    type Error = anyhow::Error;

    fn try_from(raw: RawConfig) -> Result<Self> {
        if raw.jwt_secret.trim().is_empty() {
            return Err(anyhow!("EGRESS_PROXY_JWT_SECRET must not be empty"));
        }

        let tls = parse_tls_config(&raw)?;

        let default_allowlist = match raw.allowed_domains {
            Some(ref value) if !value.trim().is_empty() => Some(DefaultAllowlist::parse(value)?),
            _ => None,
        };

        if raw.policy_bucket.trim().is_empty() {
            return Err(anyhow!("EGRESS_PROXY_POLICY_BUCKET must not be empty"));
        }

        if raw.policy_cache_ttl_secs == 0 {
            return Err(anyhow!(
                "EGRESS_PROXY_POLICY_CACHE_TTL_SECS must be greater than 0"
            ));
        }

        // TODO(sandbox-egress): Remove this test-only bypass once integration tests can exercise
        // forwarding through a non-private deterministic upstream.
        let unsafe_skip_ssrf_check = parse_bool_env(raw.unsafe_skip_ssrf_check.as_deref())?;
        if unsafe_skip_ssrf_check && raw.environment != "test" {
            return Err(anyhow!(
                "EGRESS_PROXY_UNSAFE_SKIP_SSRF_CHECK requires EGRESS_PROXY_ENV=test"
            ));
        }

        Ok(Self {
            listen_addr: raw.listen_addr,
            health_addr: raw.health_addr,
            tls,
            jwt_secret: raw.jwt_secret,
            default_allowlist,
            policy_bucket: raw.policy_bucket,
            policy_cache_ttl: Duration::from_secs(raw.policy_cache_ttl_secs),
            aws_region: raw.aws_region,
            s3_endpoint: raw.s3_endpoint,
            unsafe_skip_ssrf_check,
        })
    }
}

fn parse_tls_config(raw: &RawConfig) -> Result<TlsConfig> {
    match raw.tls_mode.trim() {
        "standalone" => {
            let (Some(cert_path), Some(key_path)) = (&raw.tls_cert, &raw.tls_key) else {
                return Err(anyhow!(
                    "EGRESS_PROXY_TLS_CERT and EGRESS_PROXY_TLS_KEY are required when \
                     EGRESS_PROXY_TLS_MODE=standalone"
                ));
            };
            Ok(TlsConfig::Standalone {
                cert_path: cert_path.clone(),
                key_path: key_path.clone(),
            })
        }
        "nlb-terminated" => {
            if raw.tls_cert.is_some() || raw.tls_key.is_some() {
                return Err(anyhow!(
                    "EGRESS_PROXY_TLS_CERT/EGRESS_PROXY_TLS_KEY must not be set when \
                     EGRESS_PROXY_TLS_MODE=nlb-terminated: the NLB's ACM certificate owns \
                     termination and stale listener-side material would silently diverge"
                ));
            }
            Ok(TlsConfig::NlbTerminated)
        }
        other => Err(anyhow!(
            "invalid EGRESS_PROXY_TLS_MODE: {other}; expected standalone or nlb-terminated"
        )),
    }
}

fn parse_bool_env(value: Option<&str>) -> Result<bool> {
    match value.map(str::trim).filter(|value| !value.is_empty()) {
        None => Ok(false),
        Some("1") => Ok(true),
        Some("0") => Ok(false),
        Some(value) => Err(anyhow!(
            "invalid boolean env value: {value}; expected 0 or 1"
        )),
    }
}

#[cfg(test)]
mod tests {
    use super::{parse_bool_env, Config, RawConfig, TlsConfig};
    use anyhow::Result;
    use std::net::SocketAddr;
    use std::path::PathBuf;

    #[test]
    fn parses_bool_env() {
        assert!(!parse_bool_env(None).expect("missing bool env should default to false"));
        assert!(!parse_bool_env(Some("")).expect("empty bool env should default to false"));
        assert!(parse_bool_env(Some("1")).expect("1 should parse as true"));
        assert!(!parse_bool_env(Some("0")).expect("0 should parse as false"));
        assert!(parse_bool_env(Some("true")).is_err());
        assert!(parse_bool_env(Some("false")).is_err());
        assert!(parse_bool_env(Some("YES")).is_err());
        assert!(parse_bool_env(Some("NO")).is_err());
        assert!(parse_bool_env(Some("maybe")).is_err());
    }

    #[test]
    fn rejects_zero_policy_cache_ttl() {
        assert!(Config::try_from(raw_config(|raw| {
            raw.policy_cache_ttl_secs = 0;
        }))
        .is_err());
    }

    #[test]
    fn standalone_mode_requires_cert_and_key() {
        let result = Config::try_from(raw_config(|raw| {
            raw.tls_cert = None;
            raw.tls_key = None;
        }));

        let error = format!("{}", result.expect_err("missing TLS material should fail"));
        assert!(error.contains("EGRESS_PROXY_TLS_CERT"), "{error}");
    }

    #[test]
    fn nlb_terminated_mode_rejects_cert_material() {
        let result = Config::try_from(raw_config(|raw| {
            raw.tls_mode = "nlb-terminated".to_string();
        }));

        let error = format!(
            "{}",
            result.expect_err("cert material under nlb mode should fail")
        );
        assert!(error.contains("must not be set"), "{error}");
    }

    #[test]
    fn nlb_terminated_mode_parses_without_tls_files() -> Result<()> {
        let config = Config::try_from(raw_config(|raw| {
            raw.tls_mode = "nlb-terminated".to_string();
            raw.tls_cert = None;
            raw.tls_key = None;
        }))?;

        assert!(matches!(config.tls, TlsConfig::NlbTerminated));
        Ok(())
    }

    #[test]
    fn rejects_unknown_tls_mode() {
        let result = Config::try_from(raw_config(|raw| {
            raw.tls_mode = "acm".to_string();
        }));

        let error = format!("{}", result.expect_err("unknown tls mode should fail"));
        assert!(error.contains("EGRESS_PROXY_TLS_MODE"), "{error}");
    }

    fn raw_config(update: impl FnOnce(&mut RawConfig)) -> RawConfig {
        let mut raw = RawConfig {
            listen_addr: "0.0.0.0:4443".parse::<SocketAddr>().unwrap(),
            health_addr: "0.0.0.0:8080".parse::<SocketAddr>().unwrap(),
            tls_mode: "standalone".to_string(),
            tls_cert: Some(PathBuf::from("tls.crt")),
            tls_key: Some(PathBuf::from("tls.key")),
            jwt_secret: "secret".to_string(),
            allowed_domains: None,
            policy_bucket: "test-bucket".to_string(),
            policy_cache_ttl_secs: 60,
            aws_region: None,
            s3_endpoint: None,
            environment: "production".to_string(),
            unsafe_skip_ssrf_check: None,
        };
        update(&mut raw);
        raw
    }
}
