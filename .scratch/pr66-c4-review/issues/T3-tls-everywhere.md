# T3 — TLS everywhere on the cluster (F7, Spec P1)

Blocked by: T2 (same files).

## Problem
Epic #1 GO/NO-GO gate starts with "TLS everywhere"; PR hardcodes http:// for
REST/gRPC/peer. API key + vectors cross plaintext. Qdrant v1.18.3 supports
service TLS + p2p TLS + enforce_internal_auth.

## Fix (user decision: enable now)
- versions.tf: add `tls = { source = "hashicorp/tls", version = "~> 4.0" }`
  (fallback if registry blocked: openssl certs as sensitive vars).
- qdrant.tf: ECDSA P-256 CA (self-signed, 10y) + per-node locally-signed certs
  (SAN = pinned private IP, 2y) via tls provider resources.
- Template: write `/etc/qdrant/tls/{ca,cert,key}.pem` 0600; mount ro into
  container; env `QDRANT__SERVICE__ENABLE_TLS=true`, `QDRANT__TLS__CERT/KEY/CA_CERT`,
  `QDRANT__CLUSTER__P2P__ENABLE_TLS=true`, `QDRANT__SERVICE__ENFORCE_INTERNAL_AUTH=true`.
- URIs → `https://<ip>:6335` (uri + bootstrap); `local.qdrant_grpc_url` → https.
- New output `qdrant_ca_cert` (public PEM, NOT sensitive) for D2/client trust.
- Extend secret-in-state disclosure (CA key + node keys join the API key; D7).
- README: TLS subsection + core-side trust note — qdrant-client 1.18 is
  native-roots-only (no CA pinning API) → D2 bakes the CA into the core image;
  local smoke installs it into the host trust store.

## DoD
- terraform validate + plan clean (tls resources added); 0 secrets in plan text.
- Smoke script proves: plaintext fails, https+CA succeeds (T5).
