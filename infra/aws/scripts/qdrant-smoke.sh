#!/usr/bin/env bash
# ---------------------------------------------------------------------------
# Phase C4 — Qdrant DoD smoke (issue #10). Executable proof that the cluster
# is healthy, authenticated, clustered, TLS-only, and serving gRPC.
#
# Every check that runs must PASS for the script to exit 0; any failure
# (missing peer, failed auth, plaintext unexpectedly working, failed gRPC
# request) exits non-zero at the end with a FAIL summary.
#
# Usage (env-driven):
#   QDRANT_PRIMARY_REST=https://10.42.32.100:6333   (required)
#   QDRANT_SECONDARY_REST=https://10.42.96.100:6333 (required)
#   QDRANT_CLUSTER_0_API_KEY=<key>                  (required)
#   QDRANT_CA_CERT=/path/ca.pem                      (https endpoints: the
#     server cert is signed by the internal CA output qdrant_ca_cert)
#   QDRANT_GRPC_URL=https://10.42.32.100:6334       (gRPC leg — REQUIRED:
#     a missing URL is a FAILURE by default. The authenticated gRPC
#     round-trip is DoD evidence, so the DoD run cannot pass without it.
#     Only QDRANT_LOCAL_DEV=1 (keyless local docker-qdrant drills) demotes
#     a missing URL to a skip.)
#   QDRANT_CLUSTER=cluster-0                        (default cluster-0)
#   QDRANT_EXPECTED_PEER_IPS=10.42.32.100,10.42.96.100  (optional strict
#     peer-URI check against /cluster)
#   QDRANT_LOCAL_DEV=1                              (explicit local-dev drill
#     mode: skips the 401 matrix against a keyless docker-qdrant and allows
#     a missing QDRANT_GRPC_URL. Production/DoD runs never set it.)
#
# The gRPC leg runs `cargo run --bin qdrant_list_collections` from the repo
# root, through the same QdrantClients the app uses. For an https:// URL the
# Rust client verifies against the OS trust store (qdrant-client 1.18 has no
# CA-pinning API): install the CA first —
#   sudo cp ca.pem /usr/local/share/ca-certificates/prossima-qdrant-ca.crt \
#     && sudo update-ca-certificates
# ---------------------------------------------------------------------------
set -uo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
REPO_ROOT="$(cd "$SCRIPT_DIR/../../.." && pwd)"

PRIMARY="${QDRANT_PRIMARY_REST:?QDRANT_PRIMARY_REST is required (e.g. https://10.42.32.100:6333)}"
SECONDARY="${QDRANT_SECONDARY_REST:?QDRANT_SECONDARY_REST is required}"
KEY="${QDRANT_CLUSTER_0_API_KEY:?QDRANT_CLUSTER_0_API_KEY is required}"
CLUSTER="${QDRANT_CLUSTER:-cluster-0}"
# Local-dev drill mode (keyless local docker-qdrant): relaxes the 401 matrix
# and allows a missing QDRANT_GRPC_URL. Default (production/DoD): strict.
LOCAL_DEV="${QDRANT_LOCAL_DEV:-0}"
CURL_CA=()
if [ -n "${QDRANT_CA_CERT:-}" ]; then
  [ -r "$QDRANT_CA_CERT" ] || { echo "FAIL: QDRANT_CA_CERT not readable: $QDRANT_CA_CERT" >&2; exit 1; }
  CURL_CA=(--cacert "$QDRANT_CA_CERT")
fi

FAILURES=0
SKIPPED=0

fail() { echo "FAIL: $*" >&2; FAILURES=$((FAILURES + 1)); }
pass() { echo "  ok: $*"; }

# curl <args...> — echoes "HTTP_CODE CURL_EXIT" (code 000 when curl itself failed).
code_of() {
  local out rc
  out="$(curl -s -o /dev/null -w '%{http_code}' --max-time 10 "${CURL_CA[@]}" "$@" 2>/dev/null)"; rc=$?
  echo "${out:-000} $rc"
}

# GET <url> [curl extra args...] — echoes the body.
body_of() { curl -s --max-time 10 "${CURL_CA[@]}" "$@" 2>/dev/null; }

# assert_cluster_json <node-label> <expected-ips-csv>  (cluster JSON on stdin).
# The python program rides in -c (NOT a heredoc): a heredoc would replace the
# piped stdin and json.load would read EOF.
ASSERT_CLUSTER_PY='
import json, sys

node, expected_csv = sys.argv[1], sys.argv[2]
try:
    d = json.load(sys.stdin).get("result", {})
except Exception as e:
    raise SystemExit("%s: /cluster body is not valid JSON (empty/unreachable?): %s" % (node, e))

peers = d.get("peers") or {}
assert len(peers) == 2, "%s: expected exactly 2 peers, got %s: %s" % (
    node, len(peers), [p.get("uri") for p in peers.values()])

raft = d.get("raft_info") or {}
role = raft.get("role")
assert role in ("Leader", "Follower", "Candidate"), "%s: raft role missing/odd: %s" % (node, raft)
term = raft.get("term") or 0
assert isinstance(term, int) and term > 0, "%s: raft term not positive: %s" % (node, raft)
pending = raft.get("pending_operations")
assert pending == 0, "%s: pending raft operations: %s" % (node, pending)

uris = [ (p.get("uri") or "") for p in peers.values() ]
for needle in [e.strip() for e in expected_csv.split(",") if e.strip()]:
    assert any(needle in u for u in uris), "%s: no peer URI contains %s (got %s)" % (node, needle, uris)

print("  ok: %s: /cluster (2 peers %s, raft %s term %s, pending 0)" % (node, sorted(uris), role, term))
'
assert_cluster_json() { python3 -c "$ASSERT_CLUSTER_PY" "$1" "$2"; }

for node_label in PRIMARY SECONDARY; do
  case "$node_label" in
    PRIMARY) URL="$PRIMARY" ;;
    *)       URL="$SECONDARY" ;;
  esac
  echo "[$node_label] $URL"

  # 1. Startup liveness ONLY (the /readyz route is plain text and BYPASSES
  #    api-key auth by design in qdrant v1.18.x — it proves shard readiness,
  #    nothing about auth).
  read -r code rc <<<"$(code_of "$URL/readyz")"
  body="$(body_of "$URL/readyz")"
  if [ "$code" = "200" ] && [ "$rc" = "0" ] && grep -q "all shards are ready" <<<"$body"; then
    pass "$node_label /readyz 200 'all shards are ready' (liveness)"
  else
    fail "$node_label /readyz: code=$code rc=$rc body='$body'"
  fi

  if [ "$LOCAL_DEV" != "1" ]; then
    # 2. Auth matrix on the PROTECTED /cluster route (v1.18.x has no
    #    /clusterz; /cluster requires api-key access).
    read -r c_nokey rc_nokey <<<"$(code_of "$URL/cluster")"
    if [ "$c_nokey" = "401" ]; then pass "$node_label /cluster without key -> 401"; else fail "$node_label /cluster without key: expected 401, got code=$c_nokey rc=$rc_nokey"; fi
    read -r c_wrong rc_wrong <<<"$(code_of -H "api-key: wrong-key-smoke" "$URL/cluster")"
    if [ "$c_wrong" = "401" ]; then pass "$node_label /cluster with WRONG key -> 401"; else fail "$node_label /cluster wrong key: expected 401, got code=$c_wrong rc=$rc_wrong"; fi
  else
    echo "  -- QDRANT_LOCAL_DEV=1: skipping the 401 matrix (local keyless dev only)"
    SKIPPED=$((SKIPPED + 1))
  fi

  # 3. Authenticated /cluster + structural assertions (2 peers, sane raft).
  read -r c_ok rc_ok <<<"$(code_of -H "api-key: $KEY" "$URL/cluster")"
  if [ "$c_ok" = "200" ] && [ "$rc_ok" = "0" ]; then
    pass "$node_label /cluster with correct key -> 200"
    if ! body_of -H "api-key: $KEY" "$URL/cluster" | assert_cluster_json "$node_label" "${QDRANT_EXPECTED_PEER_IPS:-}"; then
      fail "$node_label /cluster assertions (see above)"
    fi
  else
    fail "$node_label /cluster with correct key: expected 200, got code=$c_ok rc=$rc_ok"
  fi
done

# 4. TLS proof on the primary: the plaintext scheme must NOT work while the
#    TLS endpoint does (checked above). Only meaningful for https endpoints.
case "$PRIMARY" in
  https://*)
    PLAIN="${PRIMARY/https:/http:}"
    read -r p_code p_rc <<<"$(code_of "$PLAIN/readyz")"
    if [ "$p_code" != "200" ]; then
      pass "plaintext $PLAIN rejected (code=$p_code rc=$p_rc — not 200)"
    else
      fail "plaintext $PLAIN/readyz returned 200 — TLS is NOT enforced"
    fi
    ;;
  http://*)
    echo "  -- $PRIMARY is plaintext (local dev): skipping TLS proof"
    SKIPPED=$((SKIPPED + 1))
    ;;
esac

# 5. Real authenticated gRPC round-trip through the app's own client stack.
if [ -n "${QDRANT_GRPC_URL:-}" ]; then
  echo "[GRPC] $QDRANT_GRPC_URL (cargo run --bin qdrant_list_collections)"
  if [ "${RUST_LOG:-}" = "" ]; then export RUST_LOG=error; fi
  grpc_out="$(cd "$REPO_ROOT/core" && QDRANT_CLUSTER_0_URL="$QDRANT_GRPC_URL" \
    QDRANT_CLUSTER_0_API_KEY="$KEY" cargo run --bin qdrant_list_collections -- --cluster "$CLUSTER" 2>&1)"
  grpc_rc=$?
  echo "$grpc_out" | sed 's/^/    /'
  if [ "$grpc_rc" = "0" ] && grep -q "reachable over authenticated gRPC" <<<"$grpc_out"; then
    pass "authenticated gRPC ListCollections round-trip (exit 0)"
  else
    fail "gRPC leg: exit=$grpc_rc (URL $QDRANT_GRPC_URL; for https the CA must be in the OS trust store — see header)"
  fi
else
  # The authenticated gRPC round-trip is REQUIRED DoD evidence: a missing
  # URL FAILS the smoke in production mode. Only an explicit local-dev
  # drill (QDRANT_LOCAL_DEV=1, keyless local docker-qdrant) may skip it.
  if [ "$LOCAL_DEV" = "1" ]; then
    echo "WARNING: gRPC leg SKIPPED — QDRANT_LOCAL_DEV=1 without QDRANT_GRPC_URL (dev drill only, NOT DoD evidence)" >&2
    SKIPPED=$((SKIPPED + 1))
  else
    fail "gRPC leg: QDRANT_GRPC_URL is not set — the authenticated gRPC round-trip is required DoD evidence (set QDRANT_LOCAL_DEV=1 only for keyless local drills)"
  fi
fi

echo "-----------------------------------------------------------------"
if [ "$FAILURES" -gt 0 ]; then
  echo "QDRANT SMOKE: FAIL ($FAILURES failed, $SKIPPED skipped)"
  exit 1
fi
echo "QDRANT SMOKE: PASS (0 failed, $SKIPPED skipped)"
exit 0
