# Egress Proxy

`egress-proxy` is the first Rust service for enforcing Uday sandbox outbound network policy.

Current functionality:

- `/healthz` process health endpoint.
- TLS certificate and private-key loading.
- startup validation for proxy config, TLS assets, JWT secret, and S3 policy bucket.
- TLS-terminated proxy listener for sandbox forwarder connections.
- handshake parsing, JWT validation, S3-backed per-sandbox/workspace policy enforcement, and
  global DoH blocklist enforcement.
- server-side DNS resolution, SSRF checks on resolved addresses, upstream TCP connection, and
  bidirectional byte forwarding.
- Docker build and GitHub workflow coverage.

Not implemented yet:

- configurable idle or max-lifetime policy for established tunnels

## Configuration

```text
EGRESS_PROXY_LISTEN_ADDR=0.0.0.0:4443
EGRESS_PROXY_HEALTH_ADDR=0.0.0.0:8080
EGRESS_PROXY_TLS_MODE=standalone
EGRESS_PROXY_TLS_CERT=/etc/certs/tls.crt        # standalone mode only
EGRESS_PROXY_TLS_KEY=/etc/certs/tls.key         # standalone mode only
EGRESS_PROXY_JWT_SECRET=<shared with front>
EGRESS_PROXY_ALLOWED_DOMAINS=uday.prossimatech.com,uday.prossimatech.com
EGRESS_PROXY_POLICY_BUCKET=<s3 bucket name>
EGRESS_PROXY_POLICY_CACHE_TTL_SECS=60
EGRESS_PROXY_AWS_REGION=<bucket region>
EGRESS_PROXY_S3_ENDPOINT=                       # unset in production; test escape
EGRESS_PROXY_ENV=production
EGRESS_PROXY_UNSAFE_SKIP_SSRF_CHECK=
```

`EGRESS_PROXY_ALLOWED_DOMAINS` is an optional comma-separated list of domains allowed for all
sandboxes (the "default allowlist"). This is merged with per-workspace and per-sandbox S3
policies. A domain is allowed if it appears in any of the three sources.

`EGRESS_PROXY_TLS_MODE` selects who terminates the forwarder TLS: `standalone` (default) loads
`EGRESS_PROXY_TLS_CERT`/`EGRESS_PROXY_TLS_KEY` and terminates TLS in the proxy; `nlb-terminated`
serves plaintext behind an NLB whose ACM certificate owns termination - the listener MUST only be
reachable from the NLB security group, and setting cert/key material under this mode is a startup
error.

`EGRESS_PROXY_S3_ENDPOINT` overrides the S3 endpoint (path-style addressing, retries disabled).
Production leaves it unset; hermetic tests point it at a local S3 mock with static env
credentials (`AWS_ACCESS_KEY_ID`/`AWS_SECRET_ACCESS_KEY`), mirroring the old static-token test
escape.

`EGRESS_PROXY_UNSAFE_SKIP_SSRF_CHECK` only accepts `1`, `0`, or unset. `1` is test-only and
startup rejects it unless `EGRESS_PROXY_ENV=test`.

## Local Checks

```bash
cd egress-proxy
cargo fmt --all -- --check
cargo clippy --all-targets --all-features -- -D warnings
cargo build
cargo test --all
```
