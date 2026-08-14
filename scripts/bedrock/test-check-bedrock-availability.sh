#!/usr/bin/env bash
# ---------------------------------------------------------------------------
# Regression suite for check-bedrock-availability.sh.
#
# Exercises the REAL gate script end-to-end with a mocked `aws` CLI (canned
# JSON) and fixture config.yaml files — no AWS credentials or network needed.
# The real python3 + PyYAML are used, so the parser itself is under test; only
# `aws` is stubbed.
#
# Run:
#   ./scripts/bedrock/test-check-bedrock-availability.sh
#
# Exit 0 = all scenarios PASS; 1 = at least one FAIL.
# ---------------------------------------------------------------------------
set -euo pipefail

SCRIPT="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)/check-bedrock-availability.sh"
ORIG_PATH="$PATH"
GATE_REGION="ap-southeast-2"

PASS=0
FAILS=0
FAIL_NAMES=()

pass() { PASS=$((PASS + 1)); printf "  ✅ %s\n" "$1"; }
fail() {
  FAILS=$((FAILS + 1))
  FAIL_NAMES+=("$1")
  printf "  ❌ %s\n" "$1"
}

# ---------------------------------------------------------------------------
# Build a sed-friendly (one id per line) Bedrock list-* JSON fixture. jq, if
# present, parses it via .modelSummaries[*].modelId; otherwise the script's
# sed fallback extracts each "modelId" line.
# ---------------------------------------------------------------------------
make_foundation_json() {
  printf '{\n  "modelSummaries": [\n'
  local first=1 id
  for id in "$@"; do
    [ "$first" = 1 ] && first=0 || printf ',\n'
    printf '    {"modelId": "%s"}' "$id"
  done
  printf '\n  ]\n}\n'
}
make_profiles_json() {
  printf '{\n  "inferenceProfileSummaries": [\n'
  local first=1 id
  for id in "$@"; do
    [ "$first" = 1 ] && first=0 || printf ',\n'
    printf '    {"inferenceProfileId": "%s"}' "$id"
  done
  printf '\n  ]\n}\n'
}

# Write a mock `aws` into $FAKE_BIN. Behaviour is driven by env vars:
#   MOCK_FIXTURE_DIR  — dir containing foundation-models.json + inference-profiles.json
#   MOCK_AWS_FAIL=1   — bedrock calls exit non-zero (simulated API error)
write_mock_aws() {
  mkdir -p "$FAKE_BIN"
  cat > "$FAKE_BIN/aws" <<'AWK'
#!/usr/bin/env bash
set -euo pipefail
if [ "${1:-}" = "sts" ] && [ "${2:-}" = "get-caller-identity" ]; then
  echo '{"UserId":"AIDATEST","Account":"123456789012","Arn":"arn:aws:sts::123456789012:assumed-role/test/test"}'
  exit 0
fi
if [ "${1:-}" = "bedrock" ]; then
  if [ "${MOCK_AWS_FAIL:-0}" = "1" ]; then
    echo "An error occurred (AccessDeniedException) when calling the ${2:-} operation: mock failure" >&2
    exit 1
  fi
  case "${2:-}" in
    list-foundation-models)
      cat "${MOCK_FIXTURE_DIR}/foundation-models.json"; exit 0 ;;
    list-inference-profiles)
      cat "${MOCK_FIXTURE_DIR}/inference-profiles.json"; exit 0 ;;
    *)
      echo "mock aws: unknown bedrock op '${2:-}'" >&2; exit 1 ;;
  esac
fi
echo "mock aws: unsupported invocation: $*" >&2
exit 1
AWK
  chmod +x "$FAKE_BIN/aws"
}

# Write a stub python3 that always fails (used by the dependency-failure scenario).
write_failing_python3() {
  mkdir -p "$FAKE_BIN"
  cat > "$FAKE_BIN/python3" <<'PY'
#!/usr/bin/env bash
echo "PARSE_ERROR: simulated missing python3/PyYAML" >&2
exit 1
PY
  chmod +x "$FAKE_BIN/python3"
}

# Run the gate against fixtures. Sets GATE_EXIT / GATE_OUT / GATE_COMBINED.
# MOCK_FIXTURE_DIR and MOCK_AWS_FAIL are threaded through explicitly so the
# stubbed `aws` (a grandchild process) sees them despite set -u.
run_gate() {
  GATE_EXIT=0
  GATE_OUT=$(env \
    AWS_REGION="$GATE_REGION" \
    LITELLM_CONFIG="$FIX_CONFIG" \
    B2_EVIDENCE_DIR="$EVIDENCE_DIR" \
    MOCK_FIXTURE_DIR="${MOCK_FIXTURE_DIR:-}" \
    MOCK_AWS_FAIL="${MOCK_AWS_FAIL:-0}" \
    PATH="$RUN_PATH" \
    bash "$SCRIPT" 2>"$GATE_ERR") || GATE_EXIT=$?
  GATE_COMBINED="${GATE_OUT}
$(cat "$GATE_ERR" 2>/dev/null || true)"
}
expect_exit() {
  local want=$1 name=$2
  if [ "$GATE_EXIT" -eq "$want" ]; then pass "$name (exit $GATE_EXIT)";
  else
    fail "$name (expected exit $want, got $GATE_EXIT)"
    echo "       ----- stderr -----"; sed 's/^/       /' "$GATE_ERR" 2>/dev/null || true
    echo "       ----- stdout -----"; printf '%s\n' "$GATE_OUT" | sed 's/^/       /'
  fi
}
expect_grep() {
  local pattern=$1 name=$2
  if printf '%s\n' "$GATE_COMBINED" | grep -qE "$pattern"; then pass "$name";
  else
    fail "$name (output missing /$pattern/)"
    printf '%s\n' "$GATE_COMBINED" | sed 's/^/       /'
  fi
}

# ---------------------------------------------------------------------------
# Suite setup
# ---------------------------------------------------------------------------
SELF_TEST_ROOT="$(mktemp -d)"
FAKE_BIN="$SELF_TEST_ROOT/bin"
FIX_CONFIG="$SELF_TEST_ROOT/config.yaml"
EVIDENCE_DIR="$SELF_TEST_ROOT/evidence"
GATE_ERR="$SELF_TEST_ROOT/gate.stderr"
trap 'rm -rf "$SELF_TEST_ROOT"' EXIT

# Sanity: the script under test must exist and be syntactically valid.
bash -n "$SCRIPT" || { echo "FATAL: syntax error in gate script"; exit 1; }

# ===========================================================================
echo "Scenario 1: valid catalog, regions match → CATALOG CHECK PASSED (exit 0)"
mkdir -p "$FAKE_BIN"; rm -f "$FAKE_BIN/python3" 2>/dev/null || true
write_mock_aws
MOCK_FIXTURE_DIR="$SELF_TEST_ROOT/mock"
mkdir -p "$MOCK_FIXTURE_DIR"
make_foundation_json \
  "anthropic.claude-sonnet-5-20250929-v1:0" \
  "mistral.mistral-large-2407-v1:0" \
  > "$MOCK_FIXTURE_DIR/foundation-models.json"
make_profiles_json > "$MOCK_FIXTURE_DIR/inference-profiles.json"
cat > "$FIX_CONFIG" <<'YML'
model_list:
  - model_name: claude-sonnet-5
    litellm_params:
      model: bedrock/anthropic.claude-sonnet-5-20250929-v1:0
      aws_region_name: ap-southeast-2
  - model_name: mistral-large-latest
    litellm_params:
      model: bedrock/mistral.mistral-large-2407-v1:0
      aws_region_name: ap-southeast-2
YML
RUN_PATH="$FAKE_BIN:$ORIG_PATH"
run_gate
expect_exit 0 "valid catalog exits 0"
expect_grep "CATALOG CHECK PASSED" "valid catalog prints CATALOG CHECK PASSED"
expect_grep "OK   : 2 / 2" "valid catalog derives OK 2/2 from parsed rows"

# ===========================================================================
echo "Scenario 2: model id missing from catalog → NOT_AVAILABLE (exit 1)"
MOCK_FIXTURE_DIR="$SELF_TEST_ROOT/mock"; mkdir -p "$MOCK_FIXTURE_DIR"
make_foundation_json "anthropic.claude-sonnet-5-20250929-v1:0" \
  > "$MOCK_FIXTURE_DIR/foundation-models.json"
make_profiles_json > "$MOCK_FIXTURE_DIR/inference-profiles.json"
cat > "$FIX_CONFIG" <<'YML'
model_list:
  - model_name: claude-sonnet-5
    litellm_params:
      model: bedrock/anthropic.claude-sonnet-5-20250929-v1:0
      aws_region_name: ap-southeast-2
  - model_name: ghost-model
    litellm_params:
      model: bedrock/does.not.exist-v1:0
      aws_region_name: ap-southeast-2
YML
run_gate
expect_exit 1 "missing id exits 1"
expect_grep "NOT_AVAILABLE" "missing id classified NOT_AVAILABLE"
expect_grep "VERDICT: FAIL" "missing id prints FAIL verdict"

# ===========================================================================
echo "Scenario 3: empty + malformed config → exit 2 (could-not-run, fail closed)"
# 3a: empty model_list
cat > "$FIX_CONFIG" <<'YML'
model_list: []
YML
run_gate
expect_exit 2 "empty model_list exits 2"
expect_grep "parsed zero aliases" "empty model_list reports fail-closed"
# 3b: malformed YAML
printf 'model_list:\n  - model_name: bad\n    litellm_params\n      bad: : indent\n' > "$FIX_CONFIG"
run_gate
expect_exit 2 "malformed YAML exits 2"

# ===========================================================================
echo "Scenario 4: region mismatch (id in catalog, region ≠ gate) → REGION_MISMATCH (exit 1)"
MOCK_FIXTURE_DIR="$SELF_TEST_ROOT/mock"; mkdir -p "$MOCK_FIXTURE_DIR"
make_foundation_json "anthropic.claude-sonnet-5-20250929-v1:0" \
  > "$MOCK_FIXTURE_DIR/foundation-models.json"
make_profiles_json > "$MOCK_FIXTURE_DIR/inference-profiles.json"
cat > "$FIX_CONFIG" <<'YML'
model_list:
  - model_name: claude-sonnet-5
    litellm_params:
      model: bedrock/anthropic.claude-sonnet-5-20250929-v1:0
      aws_region_name: us-west-2
YML
run_gate
expect_exit 1 "region mismatch exits 1"
expect_grep "REGION_MISMATCH" "region mismatch classified REGION_MISMATCH"
expect_grep "fix config" "region mismatch directs operator to fix config"

# ===========================================================================
echo "Scenario 5: dependency failure (python3/PyYAML unavailable) → exit 2"
write_failing_python3
make_foundation_json "anthropic.claude-sonnet-5-20250929-v1:0" \
  > "$MOCK_FIXTURE_DIR/foundation-models.json"
make_profiles_json > "$MOCK_FIXTURE_DIR/inference-profiles.json"
cat > "$FIX_CONFIG" <<'YML'
model_list:
  - model_name: claude-sonnet-5
    litellm_params:
      model: bedrock/anthropic.claude-sonnet-5-20250929-v1:0
      aws_region_name: ap-southeast-2
YML
run_gate
expect_exit 2 "missing python3/PyYAML exits 2"
expect_grep "PyYAML" "dependency failure names PyYAML"
rm -f "$FAKE_BIN/python3"   # restore real python3 for later scenarios

# ===========================================================================
echo "Scenario 6: AWS API failure (list-foundation-models non-zero) → exit 2"
MOCK_FIXTURE_DIR="$SELF_TEST_ROOT/mock"; mkdir -p "$MOCK_FIXTURE_DIR"
make_foundation_json "anthropic.claude-sonnet-5-20250929-v1:0" \
  > "$MOCK_FIXTURE_DIR/foundation-models.json"
make_profiles_json > "$MOCK_FIXTURE_DIR/inference-profiles.json"
cat > "$FIX_CONFIG" <<'YML'
model_list:
  - model_name: claude-sonnet-5
    litellm_params:
      model: bedrock/anthropic.claude-sonnet-5-20250929-v1:0
      aws_region_name: ap-southeast-2
YML
MOCK_AWS_FAIL=1
run_gate
MOCK_AWS_FAIL=0
expect_exit 2 "AWS API failure exits 2"
expect_grep "list-foundation-models failed" "AWS API failure names the failing call"

# ===========================================================================
echo "Scenario 7: duplicate alias → exit 2 (fail closed)"
MOCK_FIXTURE_DIR="$SELF_TEST_ROOT/mock"; mkdir -p "$MOCK_FIXTURE_DIR"
make_foundation_json "anthropic.claude-sonnet-5-20250929-v1:0" \
  > "$MOCK_FIXTURE_DIR/foundation-models.json"
make_profiles_json > "$MOCK_FIXTURE_DIR/inference-profiles.json"
cat > "$FIX_CONFIG" <<'YML'
model_list:
  - model_name: claude-sonnet-5
    litellm_params:
      model: bedrock/anthropic.claude-sonnet-5-20250929-v1:0
      aws_region_name: ap-southeast-2
  - model_name: claude-sonnet-5
    litellm_params:
      model: bedrock/anthropic.claude-sonnet-5-20250929-v1:0
      aws_region_name: ap-southeast-2
YML
run_gate
expect_exit 2 "duplicate alias exits 2"
expect_grep "duplicate aliases" "duplicate alias reports fail-closed"

# ===========================================================================
echo "Scenario 8: WARN classification + scope invariant (OK+WARN == TOTAL, exit 0)"
# The 3 known DeepSeek aliases hit WARN (operator decision) regardless of the
# R1 id's catalog membership; the other entries are OK.
MOCK_FIXTURE_DIR="$SELF_TEST_ROOT/mock"; mkdir -p "$MOCK_FIXTURE_DIR"
make_foundation_json \
  "anthropic.claude-sonnet-5-20250929-v1:0" \
  "us.deepseek.r1-v1:0" \
  > "$MOCK_FIXTURE_DIR/foundation-models.json"
make_profiles_json > "$MOCK_FIXTURE_DIR/inference-profiles.json"
cat > "$FIX_CONFIG" <<'YML'
model_list:
  - model_name: claude-sonnet-5
    litellm_params:
      model: bedrock/anthropic.claude-sonnet-5-20250929-v1:0
      aws_region_name: ap-southeast-2
  - model_name: deepseek-chat
    litellm_params:
      model: bedrock/us.deepseek.r1-v1:0
      aws_region_name: ap-southeast-2
  - model_name: deepseek-v3p2
    litellm_params:
      model: bedrock/us.deepseek.r1-v1:0
      aws_region_name: ap-southeast-2
  - model_name: deepseek-v4-pro
    litellm_params:
      model: bedrock/us.deepseek.r1-v1:0
      aws_region_name: ap-southeast-2
YML
run_gate
expect_exit 0 "WARN scenario exits 0 (WARN is not a failure)"
expect_grep "WARN : 3" "WARN scenario reports 3 DeepSeek placeholders"
expect_grep "OK   : 1 / 4" "WARN scenario derives OK 1/4 (scope invariant)"
expect_grep "operator decision" "WARN scenario flags operator decision"

# ---------------------------------------------------------------------------
echo
echo "=== Results: PASS=$PASS FAIL=$FAILS ==="
if [ "$FAILS" -gt 0 ]; then
  echo "Failed scenarios:"
  for n in "${FAIL_NAMES[@]}"; do echo "  - $n"; done
  exit 1
fi
exit 0
