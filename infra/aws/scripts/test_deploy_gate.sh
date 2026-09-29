#!/usr/bin/env bash
# ---------------------------------------------------------------------------
# D4 (#16) - failure-mode tests for deploy_gate.sh.
#
# Runs the gate against a PATH-stubbed `aws` CLI (canned JSON fixtures, call
# recording). The HEADLINE case proves the DoD: a failed migration task
# BLOCKS the deploy - update-service is never invoked.
#
# No AWS, no network. Run: bash infra/aws/scripts/test_deploy_gate.sh
# ---------------------------------------------------------------------------
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
GATE="$SCRIPT_DIR/deploy_gate.sh"

TMP="$(mktemp -d)"
trap 'rm -rf "$TMP"' EXIT
mkdir -p "$TMP/bin" "$TMP/fixtures" "$TMP/state"

CALLS="$TMP/calls.log"
: >"$CALLS"

export STUB_CALLS="$CALLS"
export STUB_FIXTURES="$TMP/fixtures"
export STUB_STATE_DIR="$TMP/state"

# --- the stub ---------------------------------------------------------------
cat >"$TMP/bin/aws" <<'STUB'
#!/usr/bin/env bash
echo "$*" >> "$STUB_CALLS"
case "$1 $2" in
  "ecs describe-services")
    cat "$STUB_FIXTURES/describe-services.json"
    ;;
  "ecs describe-task-definition")
    # Echo back the requested family as a revisioned ARN, so tests can
    # assert that run-task received the resolved full ARN.
    td=""
    prev=""
    for a in "$@"; do
      if [ "$prev" = "--task-definition" ]; then td="$a"; fi
      prev="$a"
    done
    echo "{\"taskDefinition\":{\"taskDefinitionArn\":\"arn:aws:ecs:ap-southeast-2:123:task-definition/${td}:7\"}}"
    ;;
  "ecs run-task")
    cat "$STUB_FIXTURES/run-task.json"
    ;;
  "ecs describe-tasks")
    # stop-hang: never report STOPPED, even after stop-task (grace-exceeded
    # path). The default fixture (RUNNING) governs these cases.
    if [ -f "$STUB_STATE_DIR/stop-hang" ]; then
      cat "$STUB_FIXTURES/describe-tasks.json"
      exit 0
    fi
    # stopped: stop-task was issued — report the killed task.
    if [ -f "$STUB_STATE_DIR/stopped" ]; then
      cat "$STUB_FIXTURES/describe-tasks-stopped-killed.json"
      exit 0
    fi
    # Sequence support: describe-tasks.N.json answers the Nth call (1-based);
    # describe-tasks.json answers everything else.
    n=0
    [ -f "$STUB_STATE_DIR/describe-count" ] && n=$(cat "$STUB_STATE_DIR/describe-count")
    n=$((n + 1))
    echo "$n" >"$STUB_STATE_DIR/describe-count"
    if [ -f "$STUB_FIXTURES/describe-tasks.$n.json" ]; then
      cat "$STUB_FIXTURES/describe-tasks.$n.json"
    else
      cat "$STUB_FIXTURES/describe-tasks.json"
    fi
    ;;
  "ecs stop-task")
    touch "$STUB_STATE_DIR/stopped"
    echo '{"tasks":[{"taskArn":"arn:aws:ecs:ap-southeast-2:123:task/prossima-prod-ecs/abc123","lastStatus":"STOPPED"}]}'
    ;;
  "ecs update-service")
    echo '{}'
    ;;
  "ecs wait")
    echo 'stable'
    ;;
  *)
    echo "aws-stub: unhandled command: $*" >&2
    exit 9
    ;;
esac
STUB
chmod +x "$TMP/bin/aws"

# --- fixtures ---------------------------------------------------------------
cat >"$TMP/fixtures/describe-services.json" <<'EOF'
{"services":[{"networkConfiguration":{"awsvpcConfiguration":{"subnets":["subnet-aaa","subnet-bbb"],"securityGroups":["sg-111"],"assignPublicIp":"DISABLED"}}}]}
EOF

cat >"$TMP/fixtures/run-task.json" <<'EOF'
{"tasks":[{"taskArn":"arn:aws:ecs:ap-southeast-2:123:task/prossima-prod-ecs/abc123"}],"failures":[]}
EOF

task_stopped() { # $1 = exit code ("null" for never-ran container)
  cat >"$TMP/fixtures/describe-tasks.json" <<EOF
{"tasks":[{"lastStatus":"STOPPED","stopCode":"EssentialContainerExited","stoppedReason":"Essential container in task exited","containers":[{"name":"migrate","lastStatus":"STOPPED","exitCode":$1}]}]}
EOF
}

task_running() {
  cat >"$TMP/fixtures/describe-tasks.json" <<'EOF'
{"tasks":[{"lastStatus":"RUNNING","containers":[{"name":"migrate","lastStatus":"RUNNING"}]}]}
EOF
}

cat >"$TMP/fixtures/describe-tasks-stopped-killed.json" <<'EOF'
{"tasks":[{"lastStatus":"STOPPED","stopCode":"UserInitiated","stoppedReason":"Task stopped by user","containers":[{"name":"migrate","lastStatus":"STOPPED","exitCode":137}]}]}
EOF

# --- assertion helpers ------------------------------------------------------
PASS=0
FAIL=0

ok()   { echo "  PASS: $*"; PASS=$((PASS + 1)); }
bad()  {
  echo "  FAIL: $*"
  echo "      --- gate stderr (tail) ---"
  tail -5 "$TMP/stderr.log" 2>/dev/null | sed 's/^/      /'
  FAIL=$((FAIL + 1))
}

expect_exit_zero() {
  if [ "$1" -eq 0 ]; then ok "exit 0"; else bad "expected exit 0, got $1"; fi
}
expect_exit_nonzero() {
  if [ "$1" -ne 0 ]; then ok "exit non-zero ($1)"; else bad "expected non-zero exit, got 0"; fi
}
expect_called() {
  if grep -q -- "$1" "$CALLS"; then ok "called: $1"; else bad "NOT called: $1"; fi
}
expect_not_called() {
  if grep -q -- "$1" "$CALLS"; then bad "UNEXPECTEDLY called: $1"; else ok "not called: $1"; fi
}
expect_call_count() { # pattern expected-count label
  local n
  n=$(grep -c -- "$1" "$CALLS" || true)
  if [ "$n" -eq "$2" ]; then ok "$3: $n call(s)"; else bad "$3: expected $2 call(s), got $n"; fi
}

reset_state() {
  : >"$CALLS"
  rm -f "$STUB_STATE_DIR"/describe-count "$STUB_STATE_DIR"/stopped "$STUB_STATE_DIR"/stop-hang
}

gate() {
  : >"$TMP/stderr.log"
  PATH="$TMP/bin:$PATH" bash "$GATE" "$@" 2>"$TMP/stderr.log"
}

run_gate() { # sets RC to the gate's exit status without tripping set -e
  set +e
  gate "$@"
  RC=$?
  set -e
}

echo "== D4 deploy_gate.sh failure-mode tests =="

echo "-- case 1: pre-deploy, all tasks exit 0"
reset_state
task_stopped 0
run_gate pre-deploy
expect_exit_zero "$RC"
expect_call_count "run-task" 3 "gate run-tasks"
expect_not_called "update-service"
# The gate pins the resolved task-definition ARN (revision binding).
expect_called "arn:aws:ecs:ap-southeast-2:123:task-definition/prossima-prod-core-migrate:7"
expect_called "arn:aws:ecs:ap-southeast-2:123:task-definition/prossima-prod-front-migrate:7"
expect_called "ecs describe-task-definition"

echo "-- case 2: pre-deploy, migration task exits 1"
reset_state
task_stopped 1
run_gate pre-deploy
expect_exit_nonzero "$RC"
expect_not_called "update-service"
# The log hint must point at the REAL log group (/aws/ecs/<prefix>-core, not
# ...-core-migrate) and a command that exists (filter-log-events has
# --log-stream-name-prefix; get-log-events does not).
if grep -q -- "aws logs filter-log-events --log-group-name /aws/ecs/prossima-prod-core" "$TMP/stderr.log"; then ok "hint names the real log group"; else bad "hint log group wrong"; fi
if grep -q -- "/aws/ecs/prossima-prod-core-migrate" "$TMP/stderr.log"; then bad "hint suggests nonexistent -migrate group"; else ok "no nonexistent -migrate group in hint"; fi

echo "-- case 3 (HEADLINE, the DoD): deploy with a FAILED migration never rolls services"
reset_state
task_stopped 1
run_gate deploy core front-api
expect_exit_nonzero "$RC"
expect_not_called "update-service"
expect_not_called "ecs wait"

echo "-- case 4: deploy happy path (FULL set) - gate, roll, wait stable, post-deploy"
reset_state
task_stopped 0
run_gate deploy core oauth connectors connectors-workers tika front-api front-workers
expect_exit_zero "$RC"
# 3 pre-deploy gate tasks + 2 post-deploy tasks
expect_call_count "run-task" 5 "total run-tasks"
expect_call_count "post-deploy" 2 "post-deploy overrides run-tasks"
expect_call_count "update-service" 7 "service rolls"
expect_called "wait services-stable"

echo "-- case 4b: SUBSET roll defers post-deploy for families with consumers outside the roll"
reset_state
task_stopped 0
run_gate deploy core front-api
expect_exit_zero "$RC"
# Gate tasks only: front + connectors post-deploy families are skipped
# (front-workers / connectors+connectors-workers not in the roll).
expect_call_count "run-task" 3 "gate run-tasks only"
expect_call_count "post-deploy" 0 "post-deploy overrides run-tasks"
expect_call_count "update-service" 2 "service rolls"
expect_called "wait services-stable"
if grep -q "post-deploy migrations SKIPPED" "$TMP/stderr.log"; then ok "skip warnings emitted"; else bad "skip warnings missing"; fi

echo "-- case 5: STOPPED without an exit code (container never ran) blocks"
reset_state
task_stopped null
run_gate pre-deploy
expect_exit_nonzero "$RC"
expect_not_called "update-service"

echo "-- case 6: task never reaches STOPPED - timeout stops the task, then blocks the deploy"
reset_state
task_running
run_gate --timeout-seconds 2 deploy core
expect_exit_nonzero "$RC"
expect_called "ecs stop-task"
expect_call_count "ecs stop-task" 1 "exactly one stop (no double-stop via EXIT trap)"
expect_not_called "update-service"
expect_not_called "ecs wait"

echo "-- case 6b: task ignores stop-task - bounded stop-grace failure, deploy blocked"
reset_state
task_running
touch "$STUB_STATE_DIR/stop-hang"
run_gate --timeout-seconds 2 --stop-grace-seconds 2 deploy core
expect_exit_nonzero "$RC"
expect_called "ecs stop-task"
expect_call_count "ecs stop-task" 1 "exactly one stop (no double-stop via EXIT trap)"
expect_not_called "update-service"
if grep -q "did NOT reach STOPPED" "$TMP/stderr.log"; then ok "stop-grace warning emitted"; else bad "stop-grace warning missing"; fi

echo "-- case 6c: SIGTERM mid-gate stops the in-flight task before exiting"
# SIGTERM, not SIGINT: commands started asynchronously by a non-interactive
# shell begin with SIGINT ignored (POSIX), and an inherited-ignored signal
# cannot be trapped - so the INT trap only arms for foreground runs. TERM
# arms either way; the gate documents the same limitation.
reset_state
task_running
: >"$TMP/stderr.log"
PATH="$TMP/bin:$PATH" bash "$GATE" deploy core 2>"$TMP/stderr.log" &
GATE_PID=$!
sleep 2
kill -TERM "$GATE_PID"
set +e
wait "$GATE_PID"
RC=$?
set -e
expect_exit_nonzero "$RC"
expect_called "ecs stop-task"
expect_call_count "ecs stop-task" 1 "exactly one stop (no double-stop via EXIT trap)"
expect_not_called "update-service"

echo "-- case 7: roll rejects unknown service names before touching AWS"
reset_state
run_gate roll not-a-service
expect_exit_nonzero "$RC"
if [ -s "$CALLS" ]; then bad "aws was invoked despite validation failure"; else ok "no aws call on validation failure"; fi

echo "-- case 7b: wait blocks on services-stable for the named services"
reset_state
run_gate wait core front-api
expect_exit_zero "$RC"
expect_called "wait services-stable"
if grep -q -- "--services prossima-prod-core prossima-prod-front-api" "$CALLS"; then ok "wait used prefixed service list"; else bad "wait service list wrong"; fi

echo "-- case 7c: wait rejects unknown service names before touching AWS"
reset_state
run_gate wait not-a-service
expect_exit_nonzero "$RC"
if [ -s "$CALLS" ]; then bad "aws was invoked despite validation failure"; else ok "no aws call on validation failure"; fi

echo "-- case 7d: wait accepts the D5 litellm service (runbook stage-B command)"
reset_state
run_gate wait litellm
expect_exit_zero "$RC"
expect_called "wait services-stable"
if grep -q -- "--services prossima-prod-litellm" "$CALLS"; then ok "wait used the litellm service name"; else bad "litellm service name missing from wait"; fi

echo "-- case 7e: wait accepts the DBM datadog-agent family (spec #283)"
reset_state
run_gate wait datadog-agent
expect_exit_zero "$RC"
expect_called "wait services-stable"
if grep -q -- "--services prossima-prod-datadog-agent" "$CALLS"; then ok "wait used the datadog-agent service name"; else bad "datadog-agent service name missing from wait"; fi

echo "-- case 7f: wait accepts the E6 egress-proxy family (#26)"
reset_state
run_gate wait egress-proxy
expect_exit_zero "$RC"
expect_called "wait services-stable"
if grep -q -- "--services prossima-prod-egress-proxy" "$CALLS"; then ok "wait used the egress-proxy service name"; else bad "egress-proxy service name missing from wait"; fi

echo "-- case 8: run-task returning no task (provisioning failure) blocks"
reset_state
task_stopped 0
cat >"$TMP/fixtures/run-task.json" <<'EOF'
{"tasks":[],"failures":[{"arn":"...","reason":"Aggregated access denied"}]}
EOF
run_gate pre-deploy
expect_exit_nonzero "$RC"
expect_not_called "update-service"

echo "== results: $PASS passed, $FAIL failed =="
[ "$FAIL" -eq 0 ] || exit 1
