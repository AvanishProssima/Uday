#!/usr/bin/env bash
# ---------------------------------------------------------------------------
# DBM (spec #283) - functional tests for the datadog-agent image's secret
# backend (dockerfiles/datadog-agent/read_secret.sh).
#
# The script bakes into uday/datadog-agent and is the ONLY thing standing
# between the agent and the DBM passwords: if its response does not match the
# agent's protocol, EVERY handle fails and no check config loads (a global
# JSON unmarshal failure, not a per-handle one) - DBM arrives dead at the T7
# live verification. This harness pins the protocol exactly as agent 7.83.3
# implements it (comp/core/secrets/impl/fetch_secret.go: versioned envelope
# in, map[string]{value,error} out, handles WITHOUT the ENC[] wrapper).
#
# No AWS, no network, no docker. Run: bash infra/aws/scripts/test_datadog_agent_secret_backend.sh
# ---------------------------------------------------------------------------
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
REPO_ROOT="$(cd "$SCRIPT_DIR/../../.." && pwd)"
BACKEND="$REPO_ROOT/dockerfiles/datadog-agent/read_secret.sh"

TMP="$(mktemp -d)"
trap 'rm -rf "$TMP"' EXIT

# --- assertion helpers (resolver-harness idiom) ------------------------------
PASS=0
FAIL=0

ok()  { echo "  PASS: $*"; PASS=$((PASS + 1)); }
bad() { echo "  FAIL: $*"; FAIL=$((FAIL + 1)); }

run_backend() { # $1 = stdin payload file; remaining args passed verbatim.
  # stdin is attached by file redirection into the function call, and env
  # vars are set by the caller BEFORE calling (subshell-safe).
  set +e
  OUT="$(bash "$BACKEND" "${@:2}" <"$1" 2>"$TMP/stderr.log")"
  RC=$?
  set -e
  ERR="$(cat "$TMP/stderr.log")"
}

json_field() { # $1 = handle; prints "value:<v>" or "error:<e>" or "missing"
  printf '%s' "$OUT" | python3 -c '
import json, sys
data = json.load(sys.stdin)
handle = sys.argv[1]
entry = data.get(handle)
if entry is None:
    print("missing")
elif "value" in entry:
    print("value:" + entry["value"])
elif "error" in entry:
    print("error:" + entry["error"])
else:
    print("malformed")
' "$1"
}

expect_json_valid() {
  if printf '%s' "$OUT" | python3 -c 'import json,sys; json.load(sys.stdin)' 2>/dev/null; then
    ok "response is valid JSON"
  else
    bad "response is not valid JSON: $OUT"
  fi
}

expect_keyset() { # $@ = exactly the keys the response must carry (no junk)
  local got
  got="$(printf '%s' "$OUT" | python3 -c 'import json,sys; print("\n".join(sorted(json.load(sys.stdin))))')"
  local want
  want="$(printf '%s\n' "$@" | sort)"
  if [ "$got" = "$want" ]; then
    ok "keyset == {$(printf '%s ' "$@")}"
  else
    bad "keyset == {$got}, expected {$want}"
  fi
}

echo "== datadog-agent secret-backend protocol tests (agent 7.83.3 contract) =="

# The production payload: single-backend mode groups ALL handles into ONE
# call; Go's json.Marshal emits map keys sorted, so secret_backend_timeout
# sorts first, secrets middle, version last.
REAL_ENVELOPE="$TMP/real-envelope.json"
cat >"$REAL_ENVELOPE" <<'EOF'
{"secret_backend_timeout":60,"secrets":["DATADOG_DB_APP_PASSWORD","DATADOG_DB_TEMPORAL_PASSWORD"],"version":"1.1"}
EOF

echo "-- case 1: the real 7.83.3 envelope, both env vars set"
export DATADOG_DB_APP_PASSWORD="appdeadbeef00112233445566778899aabbccddeeff"
export DATADOG_DB_TEMPORAL_PASSWORD="tempcafe00011223344556677889900aabbccddee"
run_backend "$REAL_ENVELOPE"
expect_exit_zero_rc() {
  if [ "$RC" -eq 0 ]; then ok "exit 0"; else bad "expected exit 0, got $RC (stderr: $ERR)"; fi
}
expect_exit_zero_rc
expect_json_valid
expect_keyset DATADOG_DB_APP_PASSWORD DATADOG_DB_TEMPORAL_PASSWORD
if [ "$(json_field DATADOG_DB_APP_PASSWORD)" = "value:appdeadbeef00112233445566778899aabbccddeeff" ]; then
  ok "app handle carries its value as {\"value\": ...}"
else
  bad "app handle malformed: $(json_field DATADOG_DB_APP_PASSWORD)"
fi
if [ "$(json_field DATADOG_DB_TEMPORAL_PASSWORD)" = "value:tempcafe00011223344556677889900aabbccddee" ]; then
  ok "temporal handle carries its value as {\"value\": ...}"
else
  bad "temporal handle malformed: $(json_field DATADOG_DB_TEMPORAL_PASSWORD)"
fi

echo "-- case 2: field order must not matter (defensive: Go sorts today)"
ORDER_ENVELOPE="$TMP/order-envelope.json"
cat >"$ORDER_ENVELOPE" <<'EOF'
{"version":"1.1","secrets":["DATADOG_DB_APP_PASSWORD"],"secret_backend_timeout":60}
EOF
run_backend "$ORDER_ENVELOPE"
expect_exit_zero_rc
expect_json_valid
expect_keyset DATADOG_DB_APP_PASSWORD
if [ "$(json_field DATADOG_DB_APP_PASSWORD)" = "value:appdeadbeef00112233445566778899aabbccddeeff" ]; then
  ok "handle resolved despite field reorder"
else
  bad "handle lost on reorder: $(json_field DATADOG_DB_APP_PASSWORD)"
fi

echo "-- case 3: unset env var -> per-handle error field, sibling still resolved"
unset DATADOG_DB_TEMPORAL_PASSWORD
run_backend "$REAL_ENVELOPE"
expect_exit_zero_rc
expect_json_valid
expect_keyset DATADOG_DB_APP_PASSWORD DATADOG_DB_TEMPORAL_PASSWORD
if [ "$(json_field DATADOG_DB_APP_PASSWORD)" = "value:appdeadbeef00112233445566778899aabbccddeeff" ]; then
  ok "sibling handle still resolved"
else
  bad "sibling handle collateral damage: $(json_field DATADOG_DB_APP_PASSWORD)"
fi
case "$(json_field DATADOG_DB_TEMPORAL_PASSWORD)" in
  error:*) ok "missing env var -> loud per-handle error (never empty default)" ;;
  value:*) bad "missing env var silently resolved: $(json_field DATADOG_DB_TEMPORAL_PASSWORD)" ;;
  *) bad "missing env var neither value nor error: $(json_field DATADOG_DB_TEMPORAL_PASSWORD)" ;;
esac

echo "-- case 4: empty env var is as loud as an unset one"
DATADOG_DB_TEMPORAL_PASSWORD="" run_backend "$REAL_ENVELOPE"
case "$(json_field DATADOG_DB_TEMPORAL_PASSWORD)" in
  error:*) ok "empty env var -> loud per-handle error" ;;
  *) bad "empty env var not an error: $(json_field DATADOG_DB_TEMPORAL_PASSWORD)" ;;
esac

echo "-- case 5: shell metacharacters in a payload handle are neutralized"
unset DATADOG_DB_APP_PASSWORD
unset DATADOG_DB_TEMPORAL_PASSWORD
EVIL="$TMP/evil.json"
PWNED="$TMP/pwned"
cat >"$EVIL" <<EOF
{"secret_backend_timeout":60,"secrets":["X; touch $PWNED \`id\` \$(id)"],"version":"1.1"}
EOF
run_backend "$EVIL"
expect_exit_zero_rc
expect_json_valid
if [ ! -e "$PWNED" ]; then
  ok "no command execution from a hostile handle"
else
  bad "hostile handle EXECUTED (pwned file created)"
fi
evil_out="$(printf '%s' "$OUT" | python3 -c 'import json,sys; d=json.load(sys.stdin); print(list(d)[0])')"
if printf '%s' "$evil_out" | grep -q '^[A-Za-z0-9_]*$'; then
  ok "hostile handle charset-reduced to [A-Za-z0-9_]* before use ($evil_out)"
else
  bad "hostile handle survived reduction: $evil_out"
fi

echo "-- case 6: a value containing quotes/backslashes emits valid JSON"
QUOTED="$TMP/quoted.json"
printf '%s' '{"version":"1.1","secrets":["WEIRD_VAR"],"secret_backend_timeout":60}' >"$QUOTED"
WEIRD_VAR='has "quote" and \backslash' run_backend "$QUOTED"
expect_exit_zero_rc
expect_json_valid
if [ "$(json_field WEIRD_VAR)" = 'value:has "quote" and \backslash' ]; then
  ok 'quote/backslash value round-trips exactly'
else
  bad "quote/backslash value mangled: $(json_field WEIRD_VAR)"
fi

echo "-- case 7: --version probe exits 0 without reading a real payload"
set +e
OUT="$(bash "$BACKEND" --version </dev/null 2>/dev/null)"
RC=$?
set -e
if [ "$RC" -eq 0 ]; then ok "--version exits 0"; else bad "--version exit $RC"; fi

echo "== results: $PASS passed, $FAIL failed =="
[ "$FAIL" -eq 0 ] || exit 1
