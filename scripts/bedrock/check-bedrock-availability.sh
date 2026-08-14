#!/usr/bin/env bash
# ---------------------------------------------------------------------------
# B2 PREMISE GATE — Bedrock model availability in the target region.
#
# Diffs every model alias in litellm/config.yaml against what the target AWS
# account + region actually exposes (list-foundation-models +
# list-inference-profiles), AND validates each entry's aws_region_name against
# the gate region. Emits a PASS/FAIL verdict with evidence.
#
# This is the gate runner. The gate VERDICT (PASS / FAIL — what changes) is
# pasted into GitHub issue #3 by the operator who runs this — do NOT close #3
# from this script. On FAIL, see the runbook
# (Production Grade/runbooks/B2-bedrock-availability-gate.md) for whether the
# region decision reopens (NOT_AVAILABLE) or just the LiteLLM config needs
# fixing (REGION_MISMATCH).
#
# Usage:
#   AWS_REGION=ap-southeast-2 ./scripts/bedrock/check-bedrock-availability.sh
#
# Requires:
#   - aws CLI v2, credentials with bedrock:ListFoundationModels +
#     bedrock:ListInferenceProfiles on the target account.
#   - python3 with PyYAML (python3-yaml) for parsing config.yaml.
#
# Exit codes:
#   0  — CATALOG CHECK PASSED (necessary but not sufficient; run the smoke next)
#   1  — gate FAIL (one or more aliases do NOT resolve, or region mismatch)
#   2  — could not run the gate (aws/python/PyYAML missing, no creds,
#        config parse failure, AWS API error, empty/duplicate alias set)
# ---------------------------------------------------------------------------
set -euo pipefail

REGION="${AWS_REGION:-ap-southeast-2}"
# Repo root (this script lives in scripts/bedrock/).
REPO_ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
CONFIG="${LITELLM_CONFIG:-${REPO_ROOT}/litellm/config.yaml}"

# ---- preflight ------------------------------------------------------------
# Fail closed on every external dependency BEFORE doing any work, so a missing
# tool surfaces as a clean exit-2 (could-not-run) rather than a mid-run crash
# that looks like a gate failure.
if ! command -v aws >/dev/null 2>&1; then
  echo "::error::aws CLI is not installed. Install it (v2) and authenticate, then re-run." >&2
  exit 2
fi
if ! command -v python3 >/dev/null 2>&1; then
  echo "::error::python3 is required to parse config.yaml but was not found." >&2
  exit 2
fi
if ! python3 -c 'import yaml' >/dev/null 2>&1; then
  echo "::error::PyYAML (python3-yaml) is required to parse config.yaml but is not installed." >&2
  echo "   Install it, e.g.: pip3 install pyyaml  /  apt-get install python3-yaml" >&2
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

# ---- evidence bundle + temp scratch --------------------------------------
# The gate DoD requires raw AWS evidence. We persist the full JSON of both
# list-* responses into a timestamped evidence bundle (NOT deleted on exit) and
# derive the per-model table from that same snapshot. The operator pastes the
# evidence-bundle path alongside the verdict (see runbook §On PASS).
EVIDENCE_ROOT="${B2_EVIDENCE_DIR:-${REPO_ROOT}/.bedrock-gate-evidence}"
STAMP="$(date -u +%Y%m%dT%H%M%SZ)-$$"
EVIDENCE_DIR="${EVIDENCE_ROOT}/b2-gate-${STAMP}"
mkdir -p "$EVIDENCE_DIR"

# TMPDIR is scratch only (transient .tsv/.txt); the evidence bundle is kept.
TMPDIR="$(mktemp -d)"
cleanup() {
  rm -rf "$TMPDIR"
}
trap cleanup EXIT

echo "Fetching foundation models + inference profiles..."
echo "  (evidence bundle: $EVIDENCE_DIR)"
echo

# Fetch full JSON first, then derive the bare-id list from the snapshot. A
# failure of either list call is a could-not-run (exit 2), not a gate failure.
if ! aws bedrock list-foundation-models --region "$REGION" \
  --output json > "${EVIDENCE_DIR}/01-foundation-models.json" 2>"${EVIDENCE_DIR}/.foundation.err"; then
  echo "::error::list-foundation-models failed for $REGION." >&2
  echo "   stderr: $(cat "${EVIDENCE_DIR}/.foundation.err" 2>/dev/null)" >&2
  exit 2
fi
if ! aws bedrock list-inference-profiles --region "$REGION" \
  --output json > "${EVIDENCE_DIR}/02-inference-profiles.json" 2>"${EVIDENCE_DIR}/.profiles.err"; then
  echo "::error::list-inference-profiles failed for $REGION." >&2
  echo "   stderr: $(cat "${EVIDENCE_DIR}/.profiles.err" 2>/dev/null)" >&2
  exit 2
fi

# Derive the bare-id set from the persisted snapshots (table derived from the
# same evidence the operator pastes).
jq -r '.modelSummaries[*].modelId' "${EVIDENCE_DIR}/01-foundation-models.json" \
  > "$TMPDIR/foundation.txt" 2>/dev/null || sed -n 's/.*"modelId"[[:space:]]*:[[:space:]]*"\([^"]*\)".*/\1/p' \
  "${EVIDENCE_DIR}/01-foundation-models.json" > "$TMPDIR/foundation.txt"
jq -r '.inferenceProfileSummaries[*].inferenceProfileId' "${EVIDENCE_DIR}/02-inference-profiles.json" \
  > "$TMPDIR/profiles.txt" 2>/dev/null || sed -n 's/.*"inferenceProfileId"[[:space:]]*:[[:space:]]*"\([^"]*\)".*/\1/p' \
  "${EVIDENCE_DIR}/02-inference-profiles.json" > "$TMPDIR/profiles.txt"

# Combined set of every model id Bedrock will accept in this account+region.
cat "$TMPDIR/foundation.txt" "$TMPDIR/profiles.txt" | grep -v '^[[:space:]]*$' | sort -u \
  > "$TMPDIR/available.txt"
echo "Available model ids in $REGION: $(wc -l < "$TMPDIR/available.txt")"
echo

# ---- parse config.yaml: alias → (configured bedrock model id, region) ------
# Emits "<alias>\t<model_id>\t<aws_region_name>" lines. The 'bedrock/' prefix
# is stripped from the model id so it matches the catalog's bare id form.
# Any malformed entry prints a PARSE_ERROR line and exits non-zero; the bash
# wrapper maps that to exit 2 (could-not-run), NOT a gate failure (exit 1).
# Parse via a heredoc so the parser lives in-tree (no separate file). A Python
# failure (missing module, malformed YAML, bad entry) exits non-zero; the bash
# wrapper maps that to exit 2 (could-not-run), NOT a gate failure (exit 1).
if ! python3 - "$CONFIG" > "$TMPDIR/configured.tsv" 2> "$TMPDIR/parse.err" <<'PY'; then
import sys, yaml

try:
    with open(sys.argv[1]) as f:
        cfg = yaml.safe_load(f)
except FileNotFoundError:
    print(f"PARSE_ERROR: file not found: {sys.argv[1]}", file=sys.stderr)
    sys.exit(1)
except yaml.YAMLError as e:
    print(f"PARSE_ERROR: invalid YAML: {e}", file=sys.stderr)
    sys.exit(1)

if not isinstance(cfg, dict):
    print("PARSE_ERROR: top level is not a mapping (expected model_list).", file=sys.stderr)
    sys.exit(1)

model_list = cfg.get("model_list", [])
if not isinstance(model_list, list):
    print("PARSE_ERROR: model_list is not a list.", file=sys.stderr)
    sys.exit(1)

errors = []
rows = []
for i, entry in enumerate(model_list):
    if not isinstance(entry, dict):
        errors.append(f"entry #{i}: not a mapping")
        continue
    name = entry.get("model_name")
    params = entry.get("litellm_params", {})
    if not isinstance(params, dict):
        params = {}
    model = params.get("model")
    region = params.get("aws_region_name", "")
    if not name:
        errors.append(f"entry #{i}: missing model_name")
        continue
    if not model:
        errors.append(f"alias '{name}': missing litellm_params.model")
        continue
    if model.startswith("bedrock/"):
        model = model[len("bedrock/"):]
    rows.append((name, model, region))

if errors:
    for e in errors:
        print(f"PARSE_ERROR: {e}", file=sys.stderr)
    sys.exit(1)

for name, model, region in rows:
    print(f"{name}\t{model}\t{region}")
PY
  echo "::error::failed to parse $CONFIG — could not run the gate." >&2
  sed 's/^/   python: /' "$TMPDIR/parse.err" >&2
  exit 2
fi

# ---- validate parsed scope (fail closed) ----------------------------------
# An empty or duplicate alias set means parsing is incomplete; the gate must
# not issue a PASS (which a zero-row loop would otherwise do).
PARSED=$(grep -c . "$TMPDIR/configured.tsv" || true)
if [ "$PARSED" -eq 0 ]; then
  echo "::error::config.yaml parsed zero aliases — gate cannot run (fail closed)." >&2
  exit 2
fi
if [ "$(sort "$TMPDIR/configured.tsv" | uniq -d | wc -l)" -gt 0 ]; then
  echo "::error::duplicate aliases found in config.yaml — gate cannot run (fail closed):" >&2
  sort "$TMPDIR/configured.tsv" | uniq -d | sed 's/^/   /' >&2
  exit 2
fi
TOTAL="$PARSED"

# ---- diff -----------------------------------------------------------------
# Known-wrong: these 3 DeepSeek aliases route to R1 (a different model) per
# config.yaml. The gate surfaces them explicitly so the operator decides
# keep-on-native vs accept-R1 — they are NOT auto-failures.
KNOWN_WRONG_DEEPSEEK="deepseek-chat deepseek-v3p2 deepseek-v4-pro"

FAIL=0
WARN=0
OK=0
MISMATCH=0
NOTAVAIL=0
printf "%-32s %-48s %-16s %s\n" "ALIAS" "CONFIGURED_ID" "CFG_REGION" "STATUS"
printf "%-32s %-48s %-16s %s\n" "-----" "-------------" "----------" "------"

# Classification order matters (see review comments 1 & 5): a region mismatch is
# checked BEFORE catalog availability, because the catalog is queried in $REGION
# while the proxy will call from cfg_region. If they differ, the operator must
# reconcile the config region first; only then is catalog availability a
# meaningful "reopen region" signal. Otherwise a us-west-2 config diffed against
# an ap-southeast-2 catalog spuriously reports NOT_AVAILABLE.
while IFS=$'\t' read -r alias model cfg_region; do
  if echo "$KNOWN_WRONG_DEEPSEEK" | grep -qw "$alias"; then
    status="WARN (R1 placeholder — operator decision: keep-on-native vs accept)"
    WARN=$((WARN + 1))
  elif [ "$cfg_region" != "$REGION" ]; then
    status="FAIL REGION_MISMATCH (cfg region=$cfg_region != gate=$REGION — fix config, rerun)"
    MISMATCH=$((MISMATCH + 1))
    FAIL=$((FAIL + 1))
  elif ! grep -qxF "$model" "$TMPDIR/available.txt"; then
    status="FAIL NOT_AVAILABLE (no native/cross-region mapping in $REGION — may reopen region)"
    NOTAVAIL=$((NOTAVAIL + 1))
    FAIL=$((FAIL + 1))
  else
    status="OK"
    OK=$((OK + 1))
  fi
  printf "%-32s %-48s %-16s %s\n" "$alias" "$model" "$cfg_region" "$status"
done < "$TMPDIR/configured.tsv"

echo
echo "=== Summary ==="
echo "  OK   : $OK / $TOTAL"
echo "  WARN : $WARN (DeepSeek-R1 placeholder — known, operator decision)"
echo "  FAIL : $FAIL (region_mismatch=$MISMATCH, not_available=$NOTAVAIL)"
echo
echo "Evidence bundle: $EVIDENCE_DIR"
echo "  Attach/paste 01-foundation-models.json + 02-inference-profiles.json with the verdict."
echo

# ---- verdict --------------------------------------------------------------
if [ "$FAIL" -gt 0 ]; then
  echo "❌ VERDICT: FAIL — $FAIL alias(es) did not pass."
  if [ "$MISMATCH" -gt 0 ]; then
    echo "   - $MISMATCH REGION_MISMATCH: update the aws_region_name (and/or model ids) in"
    echo "     litellm/config.yaml, then RERUN the gate. This does NOT by itself reopen the"
    echo "     region decision."
  fi
  if [ "$NOTAVAIL" -gt 0 ]; then
    echo "   - $NOTAVAIL NOT_AVAILABLE: no valid native or cross-region mapping in $REGION."
    echo "     Try a cross-region profile id (us.* / apac.*), then rerun. If none exists, the"
    echo "     region decision REOPENS — see runbook §On FAIL."
  fi
  echo "   Paste this output (and the evidence bundle) into issue #3; label it 'blocked'."
  exit 1
fi

echo "✅ CATALOG CHECK PASSED — all $TOTAL aliases map to a catalog model id in $REGION."
echo "   NOTE: catalog membership is necessary but NOT sufficient. The live LiteLLM request"
echo "   can still fail on account access, IAM/SCP policy, effective source region, or proxy"
echo "   configuration. This verdict does NOT close the gate by itself."
echo "   Next REQUIRED step: the end-to-end LiteLLM smoke — see"
echo "   Production Grade/runbooks/B2-bedrock-availability-gate.md §Smoke."
exit 0
