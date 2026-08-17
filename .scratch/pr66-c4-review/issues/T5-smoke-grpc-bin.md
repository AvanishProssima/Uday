# T5 — Executable smoke + real authenticated gRPC (F5, Spec P1)

Blocked by: T3 (TLS scheme).

## Problem
Old smoke: nonexistent `/clusterz`; `/readyz` is plain-text AND bypasses auth →
cannot prove auth/cluster health; primary-only; no gRPC.

## Fix (user decision: add core bin)
- NEW `core/bin/qdrant/list_collections.rs` + Cargo.toml `[[bin]]
  qdrant_list_collections`: read-only gRPC ListCollections via
  QdrantClients::build(), hard-fails on error (unlike build()'s warn-only
  health check), prints collection names. Works against local docker (dev env)
  AND the EC2 cluster (https + native roots).
- NEW `infra/aws/scripts/qdrant-smoke.sh` (executable, bash, set -Eeuo pipefail,
  curl+jq), env-driven: QDRANT_PRIMARY_REST / QDRANT_SECONDARY_REST /
  QDRANT_CLUSTER_0_API_KEY / optional QDRANT_CA_CERT + QDRANT_GRPC_URL:
  1. per node `/readyz` no-auth → 200 + "all shards are ready" (startup only);
  2. auth matrix on `/cluster` per node: no key→401, wrong key→401, correct→200;
  3. `/cluster` assertions: peers==2, both pinned gossip URIs present,
     raft role non-null, term>0, pending_operations==0;
  4. TLS: plain http request MUST fail; https --cacert → 200;
  5. gRPC leg: cargo run --bin qdrant_list_collections with tunneled URL.
  Nonzero exit on any failure; PASS/FAIL summary.
- README DoD rewrite: both nodes' SSM tunnels, script invocation, CA-install
  step for the host, marker-on-volume check.

## DoD
- `cargo check --bins` exit 0; bin runs green against local docker qdrant.
- `bash -n` clean (+ shellcheck if available).
