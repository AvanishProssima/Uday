#!/usr/bin/env bash
# ---------------------------------------------------------------------------
# B2 PREMISE GATE — Step 2: end-to-end LiteLLM smoke.
#
# Companion to scripts/bedrock/check-bedrock-availability.sh (Step 1, the
# catalog diff). Step 1 proved every alias exists in the ap-southeast-2
# catalog; THIS script proves the proxy can actually serve one model per
# family end-to-end (handshake, streaming, ModelResponseEvent conversion) by
# invoking Bedrock through LiteLLM. All three must pass to close issue #3.
# See Production Grade/runbooks/B2-bedrock-availability-gate.md §Smoke.
#
# What it does:
#   1. Loads creds from .env at the repo root (NOT ./ front/ — that was the
#      bug: .env lives at the root).
#   2. Validates the required vars + that the two master-key vars match.
#   3. Checks docker is available + the daemon is up.
#   4. Starts the LiteLLM sidecar (detached) — or reuses one already up on
#      :4000 — and waits for /health/liveliness.
#   5. Cheap real check: the proxy must accept the master key and expose the
#      configured model list. Costs nothing (no InvokeModel).
#   6. Runs the 3 live endpoint tests (Claude / Mistral / DeepSeek). This
#      invokes Bedrock and spends a small amount of tokens.
#
# Usage:
#   bash scripts/bedrock/run-b2-smoke.sh
#
# If Claude fails with AccessDeniedException, the model exists in the catalog
# (Step 1 passed) but your account hasn't been granted access — submit the
# one-time model-access request in the Bedrock console, then re-run.
# ---------------------------------------------------------------------------
set -euo pipefail

REPO_ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
cd "$REPO_ROOT"

# ---- 1. load .env (repo root) ----------------------------------------------
if [ ! -f "$REPO_ROOT/.env" ]; then
  echo "::error::no .env at $REPO_ROOT/.env — create it first (see AGENTS.md)." >&2
  exit 2
fi
# shellcheck disable=SC1091
set -a; . "$REPO_ROOT/.env"; set +a

# ---- 2. validate required vars ---------------------------------------------
need() {
  if [ -z "${!1:-}" ]; then
    echo "::error::$1 is not set in .env" >&2
    exit 2
  fi
}
need AWS_ACCESS_KEY_ID
need AWS_SECRET_ACCESS_KEY
need AWS_REGION
need LITELLM_MASTER_KEY
need UDAY_MANAGED_LITELLM_API_KEY
if [ "$LITELLM_MASTER_KEY" != "$UDAY_MANAGED_LITELLM_API_KEY" ]; then
  echo "::error::LITELLM_MASTER_KEY != UDAY_MANAGED_LITELLM_API_KEY in .env — they must be identical." >&2
  exit 2
fi
echo "✓ env: AWS_REGION=$AWS_REGION, master key set (len=${#LITELLM_MASTER_KEY})"

# Validate the AWS creds actually authenticate BEFORE pulling the image or
# spending tokens. A malformed access key id (NOT exactly 20 chars) or a wrong
# secret surfaces here in ~1s as InvalidClientTokenId — instead of after a 1GB
# image pull and 120 tests that all fail with "The security token included in
# the request is invalid". Note: the catalog check (Step 1) may have used
# different creds from your shell, so a green Step 1 does NOT prove these .env
# creds are valid.
if ! command -v aws >/dev/null 2>&1; then
  echo "::error::aws CLI not on PATH — install it (v2), then re-run." >&2
  exit 2
fi
ACCOUNT="$(aws sts get-caller-identity --region "$AWS_REGION" --query Account --output text 2>/dev/null || true)"
if [ -z "$ACCOUNT" ]; then
  echo "::error::AWS credentials in .env are INVALID (aws sts get-caller-identity failed)." >&2
  echo "   access key id length=${#AWS_ACCESS_KEY_ID} (must be exactly 20); secret length=${#AWS_SECRET_ACCESS_KEY} (must be exactly 40)." >&2
  echo "   Re-copy the real IAM access key id + secret from the AWS console and update .env." >&2
  exit 2
fi
echo "✓ AWS creds authenticate (account $ACCOUNT)"

# ---- 3. docker -------------------------------------------------------------
if ! command -v docker >/dev/null 2>&1; then
  echo "::error::docker not on PATH. Start Docker Desktop (WSL integration) or install docker, then re-run." >&2
  exit 2
fi
if ! docker info >/dev/null 2>&1; then
  echo "::error::docker daemon not reachable. Start Docker Desktop, then re-run." >&2
  exit 2
fi

CONTAINER=uday-litellm-b2
CFG="$REPO_ROOT/litellm/config.yaml"
if [ ! -f "$CFG" ]; then
  echo "::error::litellm/config.yaml not found at $CFG" >&2
  exit 2
fi

# ---- 4. start the sidecar (ALWAYS fresh) -----------------------------------
# We always recreate the container rather than reuse one on :4000, because the
# AWS creds are baked into the container env at `docker run` time. A reused
# container keeps the OLD creds — so after you fix a bad key in .env, a reused
# sidecar still signs Bedrock requests with the old invalid key and every live
# call fails with "The security token included in the request is invalid", even
# though `aws sts get-caller-identity` now passes. The image is cached after the
# first pull, so a recreate is fast (seconds, not a re-download).
echo "→ (re)starting LiteLLM sidecar ($CONTAINER)…"
docker rm -f "$CONTAINER" >/dev/null 2>&1 || true
docker run -d --name "$CONTAINER" -p 4000:4000 \
  -e AWS_ACCESS_KEY_ID="$AWS_ACCESS_KEY_ID" \
  -e AWS_SECRET_ACCESS_KEY="$AWS_SECRET_ACCESS_KEY" \
  -e AWS_REGION="$AWS_REGION" \
  -e LITELLM_MASTER_KEY="$LITELLM_MASTER_KEY" \
  -v "$CFG:/app/config.yaml:ro" \
  ghcr.io/berriai/litellm:main-latest \
  --config /app/config.yaml --port 4000 --num_workers 4 >/dev/null

echo "→ waiting for /health/liveliness (up to 180s)…"
ok=0
for _ in $(seq 1 180); do
  if curl -sf -o /dev/null http://localhost:4000/health/liveliness; then ok=1; break; fi
  sleep 1
done
if [ "$ok" -ne 1 ]; then
  echo "::error::LiteLLM did not become healthy in 180s. Last 50 log lines:" >&2
  docker logs "$CONTAINER" --tail 50 >&2 || true
  exit 1
fi
echo "✓ LiteLLM healthy on :4000"

# ---- 5. cheap auth/config check (no InvokeModel, no tokens) ----------------
set +e
models_json="$(curl -sf -H "Authorization: Bearer $LITELLM_MASTER_KEY" http://localhost:4000/v1/models)"
n="$(printf '%s' "$models_json" | grep -o '"id"' | wc -l | tr -d ' ')"
set -e
if [ -z "$models_json" ] || [ "$n" -lt 1 ]; then
  echo "::error::proxy rejected the master key or returned no models. Check LITELLM_MASTER_KEY == UDAY_MANAGED_LITELLM_API_KEY." >&2
  exit 1
fi
echo "✓ proxy auth ok, $n model(s) exposed via /v1/models"

# ---- 6. the smoke (invokes Bedrock — spends tokens) ------------------------
echo "→ running live smoke: Claude / Mistral / DeepSeek"
echo "  (Claude may need a one-time model-access request in the Bedrock console)"
cd "$REPO_ROOT/front"
exec env NODE_ENV=test RUN_LLM_TEST=true \
  npm run test -- --config lib/model_constructors/test/vite.config.js --bail 1 \
  lib/model_constructors/test/endpoints/anthropic_claude_sonnet_five_global_litellm.test.ts \
  lib/model_constructors/test/endpoints/mistral_mistral_large_global_litellm.test.ts \
  lib/model_constructors/test/endpoints/deepseek_deepseek_chat_global_litellm.test.ts
