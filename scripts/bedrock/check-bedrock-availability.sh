#!/usr/bin/env bash
# ---------------------------------------------------------------------------
# B2 PREMISE GATE — Bedrock model availability in the target region.
#
# Diffs every model alias in litellm/config.yaml against what the target AWS
# account + region actually exposes (list-foundation-models +
# list-inference-profiles). Emits a PASS/FAIL verdict with evidence.
#
# This is the gate runner. The gate VERDICT (PASS / FAIL — what changes) is
# pasted into GitHub issue #3 by the operator who runs this — do NOT close #3
# from this script. On FAIL the region decision reopens (see the plan §B1 and
# the workflow doc §5).
#
# Usage:
#   AWS_REGION=ap-southeast-2 ./scripts/bedrock/check-bedrock-availability.sh
#
# Requires: aws CLI v2 with credentials that can call bedrock:ListFoundationModels
# and bedrock:ListInferenceProfiles on the target account.
#
# Exit codes:
#   0  — all aliases resolve to a real Bedrock model id (gate PASS)
#   1  — one or more aliases do NOT resolve (gate FAIL)
#   2  — could not run the gate (aws CLI missing, no creds, region error)
# ---------------------------------------------------------------------------
set -euo pipefail

REGION="${AWS_REGION:-ap-southeast-2}"
# Repo root (this script lives in scripts/bedrock/).
REPO_ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
CONFIG="${REPO_ROOT}/litellm/config.yaml"

# ---- preflight ------------------------------------------------------------
if ! command -v aws >/dev/null 2>&1; then
  echo "::error::aws CLI is not installed. Install it (v2) and authenticate, then re-run." >&2
  exit 2
fi
if [ ! -f "$CONFIG" ]; then
  echo "::error::litellm/config.yaml not found at $CONFIG" >&2
  exit 2
fi

# Confirm the caller actually has working creds before the loops below, so a
# credential failure surfaces as a clean exit-2 rather than a per-model error.
if ! aws sts get-caller-identity --region "$REGION" >/dev/null 2>&1; then
  echo "::error::aws credentials invalid or insufficient for region $REGION." >&2
  echo "   Run 'aws sts get-caller-identity' to debug." >&2
  exit 2
fi

echo "=== B2 Bedrock availability gate (region=$REGION) ==="
echo

# ---- fetch the full Bedrock catalog into temp files -----------------------
TMPDIR="$(mktemp -d)"
trap 'rm -rf "$TMPDIR"' EXIT

echo "Fetching foundation models + inference profiles..."
aws bedrock list-foundation-models --region "$REGION" \
  --query 'modelSummaries[*].modelId' --output text | tr '\t' '\n' \
  > "$TMPDIR/foundation.txt" || {
    echo "::error::list-foundation-models failed for $REGION." >&2
    exit 2
  }
# Cross-region inference profiles (us.* / apac.* prefixes route cross-region).
aws bedrock list-inference-profiles --region "$REGION" \
  --query 'inferenceProfileSummaries[*].inferenceProfileId' --output text | tr '\t' '\n' \
  > "$TMPDIR/profiles.txt" || {
    echo "::error::list-inference-profiles failed for $REGION." >&2
    exit 2
  }

# Combined set of every model id Bedrock will accept in this account+region.
cat "$TMPDIR/foundation.txt" "$TMPDIR/profiles.txt" | sort -u > "$TMPDIR/available.txt"
echo "Available model ids in $REGION: $(wc -l < "$TMPDIR/available.txt")"
echo

# ---- parse config.yaml: alias → configured bedrock model id ---------------
# Use python (always available) to avoid a yaml dependency in bash. Emits
# "<alias>\t<configured_model_id>" lines. The 'bedrock/' prefix is stripped
# from the model id so it matches the catalog's bare id form.
python3 - "$CONFIG" <<'PY' > "$TMPDIR/configured.tsv"
import sys, yaml
with open(sys.argv[1]) as f:
    cfg = yaml.safe_load(f)
for entry in cfg.get("model_list", []):
    alias = entry["model_name"]
    model = entry["litellm_params"]["model"]
    # strip the 'bedrock/' host prefix LiteLLM uses
    if model.startswith("bedrock/"):
        model = model[len("bedrock/"):]
    print(f"{alias}\t{model}")
PY

# ---- diff -----------------------------------------------------------------
# Known-wrong: these 3 DeepSeek aliases route to R1 (a different model) per
# config.yaml. The gate surfaces them explicitly so the operator decides
# keep-on-native vs accept-R1 — they are NOT auto-failures.
KNOWN_WRONG_DEEPSEEK="deepseek-chat deepseek-v3p2 deepseek-v4-pro"

FAIL=0
WARN=0
printf "%-32s %-45s %s\n" "ALIAS" "CONFIGURED_ID" "STATUS"
printf "%-32s %-45s %s\n" "-----" "-------------" "------"

while IFS=$'\t' read -r alias model; do
  if grep -qxF "$model" "$TMPDIR/available.txt"; then
    status="OK"
  elif echo "$KNOWN_WRONG_DEEPSEEK" | grep -qw "$alias"; then
    status="WARN (routes to R1 — different model; decide keep-on-native vs accept)"
    WARN=$((WARN + 1))
  else
    status="FAIL (not available in $REGION)"
    FAIL=$((FAIL + 1))
  fi
  printf "%-32s %-45s %s\n" "$alias" "$model" "$status"
done < "$TMPDIR/configured.tsv"

echo
echo "=== Summary ==="
echo "  OK : $((15 - FAIL - WARN)) / 15"
echo "  WARN: $WARN (DeepSeek-R1 placeholder — known, operator decision)"
echo "  FAIL: $FAIL (missing — gate-failing)"
echo

# ---- verdict --------------------------------------------------------------
if [ "$FAIL" -gt 0 ]; then
  echo "❌ VERDICT: FAIL — $FAIL alias(es) do not resolve to a Bedrock model in $REGION."
  echo "   This REOPENS THE REGION DECISION (plan §Decisions)."
  echo "   Paste this output into issue #3 and label it 'blocked'."
  exit 1
fi

echo "✅ VERDICT: PASS — every non-DeepSeek alias resolves to a real Bedrock model id."
echo "   DeepSeek aliases ($WARN) are the known R1 placeholder; record the operator"
echo "   decision (keep-on-native / accept-R1) in issue #3, then close it."
exit 0
