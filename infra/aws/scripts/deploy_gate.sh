#!/usr/bin/env bash
# ---------------------------------------------------------------------------
# D4 (#16) - migration pre-deploy gate for the Prossima ECS deployment.
#
# Migrations must run BEFORE the new service code is rolled out, and a
# migration failure must BLOCK the deploy. This script drives the three
# RUN-TASK-ONLY task definitions in ecs_app.tf section (10):
#
#   <prefix>-core-migrate        init_db (both Postgres stores; fails loudly
#                                on a missing/empty DSN since D4)
#   <prefix>-connectors-migrate  node dist/migrate.js --command pre-deploy
#   <prefix>-front-migrate       node dist/migrate.js --command pre-deploy
#
# Subcommands:
#   pre-deploy              Run the 3 gate tasks, poll to STOPPED, fail on a
#                           non-zero container exit. Roll NOTHING.
#   post-deploy             Run front + connectors POST-deploy migrations
#                           (run-task --overrides command swap). Only after
#                           the new code is live.
#   roll <service>...       aws ecs update-service --force-new-deployment on
#                           each named service (validated against the known
#                           D2 service list, without the prefix).
#   wait <service>...       aws ecs wait services-stable on each named
#                           service (same validation as roll) — the
#                           Terraform-path step between an apply and
#                           post-deploy.
#   deploy <service>...     The one-shot: pre-deploy -> roll ->
#                           wait services-stable -> post-deploy. The roll is
#                           unreachable while the gate fails. A family's
#                           post-deploy migrations run only when EVERY schema
#                           consumer of that family is in the rolled set
#                           (connectors-migrate -> connectors +
#                           connectors-workers; front-migrate -> front-api +
#                           front-workers); otherwise they are SKIPPED with a
#                           warning (contract migrations must not meet
#                           still-old consumers).
#
# If the gate times out (or is interrupted) while a migration task is in
# flight, the task is STOPPED via ecs stop-task and confirmed STOPPED before
# the gate fails — a retry can never race a second runner against the same
# pending DDL (--stop-grace-seconds bounds that confirmation wait).
#
# Signal note: SIGTERM cleanup works everywhere, but a gate started in the
# BACKGROUND by a non-interactive shell begins with SIGINT ignored (POSIX
# async-command rule) and an inherited-ignored signal cannot be trapped —
# send SIGTERM (or let the timeout path handle it) for backgrounded runs.
#
# Network configuration is read LIVE from the running front-api service
# (describe-services), so the run-tasks always match the services' subnets +
# SG - no hardcoded network state to drift. The script NEVER handles DSN
# values: the ECS execution role injects them from Secrets Manager inside the
# task (nothing secret passes through argv or this process).
#
# Testing: test_deploy_gate.sh exercises the failure modes against a stubbed
# `aws` CLI - run it after any change here.
#
# Usage:
#   ./scripts/deploy_gate.sh deploy core oauth connectors connectors-workers \
#       tika front-api front-workers
#   ./scripts/deploy_gate.sh pre-deploy
#   ./scripts/deploy_gate.sh post-deploy
#   ./scripts/deploy_gate.sh roll core oauth connectors connectors-workers \
#       tika front-api front-workers
# ---------------------------------------------------------------------------
set -euo pipefail

DEFAULT_CLUSTER="prossima-prod-ecs"
DEFAULT_NAME_PREFIX="prossima-prod"
DEFAULT_REGION="ap-southeast-2"
DEFAULT_TIMEOUT_SECONDS=900
DEFAULT_STOP_GRACE_SECONDS=300
POLL_INTERVAL_SECONDS=5

CLUSTER="$DEFAULT_CLUSTER"
NAME_PREFIX="$DEFAULT_NAME_PREFIX"
REGION="$DEFAULT_REGION"
TIMEOUT_SECONDS="$DEFAULT_TIMEOUT_SECONDS"
STOP_GRACE_SECONDS="$DEFAULT_STOP_GRACE_SECONDS"

# Pre-deploy gate order: core first (both stores), then the Node workspaces.
GATE_FAMILIES=(core-migrate connectors-migrate front-migrate)
POST_DEPLOY_FAMILIES=(connectors-migrate front-migrate)
KNOWN_SERVICES=(core oauth connectors connectors-workers tika litellm web-session egress-proxy front-api front-workers datadog-agent)
# Post-deploy migrations include CONTRACT changes (drop/reshape): they may
# only run once EVERY service consuming that schema runs the new release. In
# a one-shot `deploy` that means all of a family's consumers must be in the
# rolled (and waited-stable) set — otherwise the family is SKIPPED with a
# warning (the deploy itself still succeeds; the migrations are deferred,
# not lost). Format: "<family>:<consumer consumer ...>".
POST_DEPLOY_CONSUMERS=(
  "connectors-migrate:connectors connectors-workers"
  "front-migrate:front-api front-workers"
)
# Family -> CloudWatch log-group suffix, mirroring the
# aws_cloudwatch_log_group.d2 names in ecs_app.tf: the migrate task defs log
# into the SERVICE family groups below — there is no group named after a
# migrate family itself. Format: "<family>:<log-group-suffix>".
LOG_GROUP_FOR_FAMILY=(
  "core-migrate:core"
  "connectors-migrate:connectors"
  "front-migrate:front-workers"
)
# Reference service for network configuration (subnets + SG always in sync).
NETWORK_SOURCE_SERVICE="front-api"

log_group_for_family() {
  local family="$1" entry
  for entry in "${LOG_GROUP_FOR_FAMILY[@]}"; do
    if [ "${entry%%:*}" = "$family" ]; then
      printf '%s' "${entry#*:}"
      return 0
    fi
  done
  die "no log group mapped for family '${family}' (update LOG_GROUP_FOR_FAMILY)"
}

die() {
  echo "DEPLOY-GATE-FATAL: $*" >&2
  exit 1
}

usage() {
  # Header comment block, anchored (no magic line numbers to rot): from the
  # first comment line through the line before `set -euo pipefail`.
  sed -n '3,/^set -euo/p' "$0" | sed '$d' | sed 's/^# \{0,1\}//'
  exit 2
}

# jsonget <python-expr-on-d>  - parse stdin JSON; empty string when absent.
# Only ever called with literal expressions from this script.
jsonget() {
  python3 -c "
import json, sys
try:
    d = json.load(sys.stdin)
    v = $1
    if v is None:
        print('')
    else:
        print(v)
except Exception:
    print('')
"
}

require_aws() {
  command -v aws >/dev/null 2>&1 || die "aws CLI not found on PATH"
  command -v python3 >/dev/null 2>&1 || die "python3 not found on PATH (JSON parsing)"
}

# Read subnets + security groups from the live network configuration of the
# reference service. A run-task started with these lands exactly where the
# service tasks land (same data-store SG ingress, same NAT egress).
load_network_configuration() {
  local net
  net=$(aws ecs describe-services \
    --cluster "$CLUSTER" \
    --region "$REGION" \
    --services "${NAME_PREFIX}-${NETWORK_SOURCE_SERVICE}" \
    --output json) || die "describe-services failed for ${NAME_PREFIX}-${NETWORK_SOURCE_SERVICE}"
  SUBNETS=$(printf '%s' "$net" | jsonget '",".join(d["services"][0]["networkConfiguration"]["awsvpcConfiguration"]["subnets"])')
  SECURITY_GROUPS=$(printf '%s' "$net" | jsonget '",".join(d["services"][0]["networkConfiguration"]["awsvpcConfiguration"]["securityGroups"])')
  [ -n "$SUBNETS" ] || die "no subnets found on ${NAME_PREFIX}-${NETWORK_SOURCE_SERVICE} network configuration"
  [ -n "$SECURITY_GROUPS" ] || die "no security groups found on ${NAME_PREFIX}-${NETWORK_SOURCE_SERVICE} network configuration"
}

# The migration task currently in flight (empty when none). Tracked so every
# abort path — gate timeout, SIGINT/SIGTERM, any unexpected exit — can stop a
# task that may still be mutating the database, instead of leaving it running
# past the operator who has already given up on the deploy.
CURRENT_TASK_ARN=""
CURRENT_TASK_FAMILY=""

# stop_task_and_wait <family> <task-arn> <reason>
#   Stop a runaway migration task and confirm it reached STOPPED. Bounded by
#   STOP_GRACE_SECONDS (Fargate delivers SIGTERM, then SIGKILL after the
#   task's stop timeout); a stop that cannot be confirmed is a loud warning,
#   never a silent success.
stop_task_and_wait() {
  local family="$1"
  local task_arn="$2"
  local reason="$3"
  echo "[deploy-gate] ${reason}: stopping task ${family} (${task_arn}) and waiting for STOPPED" >&2
  if ! aws ecs stop-task \
    --cluster "$CLUSTER" \
    --region "$REGION" \
    --task "$task_arn" \
    --output json >/dev/null; then
    echo "[deploy-gate] WARNING: stop-task FAILED for ${task_arn} — the task may still be running; stop it in the ECS console before retrying" >&2
    return 1
  fi
  local stop_deadline_epoch_seconds=$(( $(date +%s) + STOP_GRACE_SECONDS ))
  local detail last_status
  while :; do
    if ! detail=$(aws ecs describe-tasks \
      --cluster "$CLUSTER" \
      --region "$REGION" \
      --tasks "$task_arn" \
      --output json); then
      echo "[deploy-gate] WARNING: describe-tasks failed while confirming STOPPED for ${task_arn}" >&2
      return 1
    fi
    last_status=$(printf '%s' "$detail" | jsonget 'd["tasks"][0]["lastStatus"]')
    if [ "$last_status" = "STOPPED" ]; then
      echo "[deploy-gate] task ${family} confirmed STOPPED after stop-task" >&2
      return 0
    fi
    if [ "$(date +%s)" -ge "$stop_deadline_epoch_seconds" ]; then
      echo "[deploy-gate] WARNING: task ${family} (${task_arn}) did NOT reach STOPPED within ${STOP_GRACE_SECONDS}s of stop-task — it may STILL be mutating the database; check the ECS console before retrying" >&2
      return 1
    fi
    sleep "$POLL_INTERVAL_SECONDS" & wait $!
  done
}

on_terminating_signal() {
  local signal_name="$1"
  local exit_code=130
  if [ "$signal_name" = "TERM" ]; then
    exit_code=143
  fi
  trap - INT TERM EXIT
  if [ -n "$CURRENT_TASK_ARN" ]; then
    # Best-effort: stop_task_and_wait already warns on its own failure paths,
    # and set -e must not turn a failed stop into a skipped exit code below.
    stop_task_and_wait "$CURRENT_TASK_FAMILY" "$CURRENT_TASK_ARN" "received SIG${signal_name}" || true
  fi
  echo "DEPLOY-GATE-FATAL: aborted by SIG${signal_name} while gating ${CURRENT_TASK_FAMILY:-<no task>}" >&2
  exit "$exit_code"
}

on_exit_cleanup() {
  local rc=$?
  trap - INT TERM EXIT
  if [ -n "$CURRENT_TASK_ARN" ]; then
    # An unexpected exit with a task in flight (e.g. a describe-tasks
    # failure): the task may still be running DDL — stop it. Best-effort
    # (see on_terminating_signal) so the original status survives.
    stop_task_and_wait "$CURRENT_TASK_FAMILY" "$CURRENT_TASK_ARN" "gate exiting (status ${rc}) with task in flight" || true
  fi
  exit "$rc"
}
trap 'on_terminating_signal INT' INT
trap 'on_terminating_signal TERM' TERM
trap on_exit_cleanup EXIT

# resolve_task_definition_arn <family>
#   Resolve the family's latest ACTIVE revision to its exact ARN. The gate
#   runs THAT revision (pinned at resolution time, logged in the gate output
#   — the record of exactly which migration configuration was gated). The
#   two-stage Terraform runbook depends on this binding: stage 1 applies
#   ONLY the migration task defs, so the gate that follows tests the very
#   revisions the deploy carries.
resolve_task_definition_arn() {
  local family="$1"
  local out arn
  out=$(aws ecs describe-task-definition \
    --region "$REGION" \
    --task-definition "${NAME_PREFIX}-${family}" \
    --output json) || die "describe-task-definition failed for ${NAME_PREFIX}-${family}"
  arn=$(printf '%s' "$out" | jsonget 'd["taskDefinition"]["taskDefinitionArn"]')
  [ -n "$arn" ] || die "no taskDefinitionArn found for ${NAME_PREFIX}-${family}"
  printf '%s' "$arn"
}

# run_gate_task <family> [overrides-json]
#   Start one run-task and BLOCK until STOPPED; die on failure. The container
#   exit code is the gate verdict: 0 = pass, anything else (or absent, for a
#   task that never started its container) = the deploy is blocked.
run_gate_task() {
  local family="$1"
  local overrides="${2:-}"
  local task_definition
  task_definition=$(resolve_task_definition_arn "$family")

  local net_config="awsvpcConfiguration={subnets=[${SUBNETS}],securityGroups=[${SECURITY_GROUPS}],assignPublicIp=DISABLED}"

  local args=(
    ecs run-task
    --cluster "$CLUSTER"
    --region "$REGION"
    --launch-type FARGATE
    --task-definition "$task_definition"
    --network-configuration "$net_config"
  )
  if [ -n "$overrides" ]; then
    args+=(--overrides "$overrides")
  fi

  echo "[deploy-gate] ${family}: gating ${task_definition}"
  local out task_arn
  if ! out=$(aws "${args[@]}" --output json); then
    die "run-task failed for ${task_definition}"
  fi
  task_arn=$(printf '%s' "$out" | jsonget 'd["tasks"][0]["taskArn"] if d.get("tasks") else ""')
  if [ -z "$task_arn" ]; then
    local failure
    failure=$(printf '%s' "$out" | jsonget 'd.get("failures", [{}])[0].get("reason", "unknown reason")')
    die "run-task returned no task for ${task_definition} (reason: ${failure})"
  fi
  echo "[deploy-gate] task started: ${task_arn}"

  wait_for_task "$family" "$task_arn"
}

# wait_for_task <family> <task-arn>
wait_for_task() {
  local family="$1"
  local task_arn="$2"
  local deadline_epoch_seconds=$(( $(date +%s) + TIMEOUT_SECONDS ))
  local detail last_status

  CURRENT_TASK_FAMILY="$family"
  CURRENT_TASK_ARN="$task_arn"

  while :; do
    detail=$(aws ecs describe-tasks \
      --cluster "$CLUSTER" \
      --region "$REGION" \
      --tasks "$task_arn" \
      --output json) || die "describe-tasks failed for ${task_arn}"
    last_status=$(printf '%s' "$detail" | jsonget 'd["tasks"][0]["lastStatus"]')
    if [ "$last_status" = "STOPPED" ]; then
      break
    fi
    if [ "$(date +%s)" -ge "$deadline_epoch_seconds" ]; then
      # Do not just exit: the task may still be mid-DDL. Stop it and confirm
      # STOPPED, so a retry can never start a second runner against the same
      # pending migration. Clear the tracked ARN FIRST (the EXIT trap must
      # not issue a second stop), and keep the stop best-effort so the
      # blocking die() below always runs.
      CURRENT_TASK_ARN=""
      stop_task_and_wait "$family" "$task_arn" "gate timeout after ${TIMEOUT_SECONDS}s" || true
      die "task ${family} did not reach STOPPED within ${TIMEOUT_SECONDS}s (lastStatus: ${last_status:-unknown}) — task stopped, deploy blocked"
    fi
    sleep "$POLL_INTERVAL_SECONDS" & wait $!
  done

  CURRENT_TASK_ARN=""

  local exit_code stop_code stop_reason
  exit_code=$(printf '%s' "$detail" | jsonget 'd["tasks"][0]["containers"][0].get("exitCode")')
  stop_code=$(printf '%s' "$detail" | jsonget 'd["tasks"][0].get("stopCode", "")')
  stop_reason=$(printf '%s' "$detail" | jsonget 'd["tasks"][0].get("stoppedReason", "")')

  if [ "$exit_code" != "0" ]; then
    local log_group
    log_group="/aws/ecs/${NAME_PREFIX}-$(log_group_for_family "$family")"
    cat >&2 <<EOF
DEPLOY-GATE-FATAL: migration task ${family} FAILED - deploy blocked.
  exitCode:     ${exit_code:-<none - container never ran (provisioning failure)>}
  stopCode:     ${stop_code:-unknown}
  stoppedReason: ${stop_reason:-unknown}
  Logs (CloudWatch): the family's log group, filtered on the migrate stream prefix:
    aws logs filter-log-events --log-group-name ${log_group} \\
      --log-stream-name-prefix migrate --region ${REGION}
EOF
    exit 1
  fi
  echo "[deploy-gate] ${family} OK (exit 0)"
}

post_deploy_overrides() {
  local container="$1"
  printf '{"containerOverrides":[{"name":"%s","command":["node","dist/migrate.js","--command","post-deploy","--execute"]}]}' "$container"
}

cmd_pre_deploy() {
  require_aws
  load_network_configuration
  local family
  for family in "${GATE_FAMILIES[@]}"; do
    run_gate_task "$family"
  done
  echo "[deploy-gate] pre-deploy gate PASSED (all ${#GATE_FAMILIES[@]} tasks exit 0)"
}

cmd_post_deploy() {
  require_aws
  load_network_configuration
  echo "[deploy-gate] post-deploy: assumes EVERY schema consumer of both families runs the new release (connectors + connectors-workers, front-api + front-workers) — the runbook's wait step comes first"
  local family
  for family in "${POST_DEPLOY_FAMILIES[@]}"; do
    run_gate_task "$family" "$(post_deploy_overrides "$family")"
  done
  echo "[deploy-gate] post-deploy migrations PASSED (${#POST_DEPLOY_FAMILIES[@]} tasks exit 0)"
}

# Run post-deploy migrations for exactly the families whose FULL schema
# consumer set is inside the rolled service list (see POST_DEPLOY_CONSUMERS).
# Families with missing consumers are skipped with a loud warning: running
# contract migrations while a consumer still serves old code breaks it.
run_post_deploy_for_rolled_services() {
  local rolled=("$@")
  local ran=0 skipped=0 entry family consumers consumer
  for entry in "${POST_DEPLOY_CONSUMERS[@]}"; do
    family="${entry%%:*}"
    consumers="${entry#*:}"
    local missing=""
    for consumer in $consumers; do
      local found=0 svc
      for svc in "${rolled[@]}"; do
        if [ "$svc" = "$consumer" ]; then found=1; break; fi
      done
      if [ "$found" = "0" ]; then missing="${missing} ${consumer}"; fi
    done
    if [ -n "$missing" ]; then
      skipped=$((skipped + 1))
      cat >&2 <<EOF
[deploy-gate] WARNING: ${family} post-deploy migrations SKIPPED — schema consumers not in this roll:${missing}.
  Contract migrations must wait until every consumer runs the new code. Complete
  the roll (re-deploy including the missing services) to unblock them.
EOF
      continue
    fi
    run_gate_task "$family" "$(post_deploy_overrides "$family")"
    ran=$((ran + 1))
  done
  echo "[deploy-gate] post-deploy: ${ran} family/families run, ${skipped} skipped"
}

validate_service_name() {
  local svc="$1" k
  for k in "${KNOWN_SERVICES[@]}"; do
    if [ "$svc" = "$k" ]; then return 0; fi
  done
  die "unknown service '${svc}' (known: ${KNOWN_SERVICES[*]})"
}

cmd_roll() {
  [ $# -ge 1 ] || die "roll requires at least one service name (e.g. roll core front-api)"
  local svc
  for svc in "$@"; do
    validate_service_name "$svc"
  done
  for svc in "$@"; do
    echo "[deploy-gate] rolling ${NAME_PREFIX}-${svc} (force-new-deployment)"
    aws ecs update-service \
      --cluster "$CLUSTER" \
      --region "$REGION" \
      --service "${NAME_PREFIX}-${svc}" \
      --force-new-deployment \
      --output json >/dev/null
  done
}

# cmd_wait <service>...
#   aws ecs wait services-stable for the named services. This is the
#   TF-path runbook's step between an apply and post-deploy: no
#   aws_ecs_service sets wait_for_steady_state (deliberately — it would
#   make EVERY apply block on service stability, holding the state lock
#   through unrelated in-flight deployments), so Terraform returns while
#   old tasks may still be serving. Post-deploy contract migrations must
#   wait for the new code to actually be live.
cmd_wait() {
  [ $# -ge 1 ] || die "wait requires at least one service name (e.g. wait core front-api)"
  local svc
  for svc in "$@"; do
    validate_service_name "$svc"
  done
  require_aws
  local prefixed=()
  for svc in "$@"; do
    prefixed+=("${NAME_PREFIX}-${svc}")
  done
  echo "[deploy-gate] waiting for services-stable: ${prefixed[*]}"
  aws ecs wait services-stable \
    --cluster "$CLUSTER" \
    --region "$REGION" \
    --services "${prefixed[@]}" \
    || die "services-stable wait failed for: ${prefixed[*]}"
  echo "[deploy-gate] services stable: ${prefixed[*]}"
}

cmd_deploy() {
  local services=("$@")
  [ $# -ge 1 ] || die "deploy requires at least one service name (e.g. deploy core front-api)"
  cmd_pre_deploy
  cmd_roll "${services[@]}"
  local prefixed=()
  local svc
  for svc in "${services[@]}"; do
    prefixed+=("${NAME_PREFIX}-${svc}")
  done
  echo "[deploy-gate] waiting for services-stable: ${prefixed[*]}"
  aws ecs wait services-stable \
    --cluster "$CLUSTER" \
    --region "$REGION" \
    --services "${prefixed[@]}" \
    || die "services-stable wait failed for: ${prefixed[*]}"
  # Only families whose complete schema-consumer set just rolled (and is
  # stable) get their post-deploy migrations; the rest are deferred with a
  # warning — never run contract migrations against still-old consumers.
  run_post_deploy_for_rolled_services "${services[@]}"
  echo "[deploy-gate] DEPLOY COMPLETE: gate -> roll(${prefixed[*]}) -> stable -> post-deploy"
}

main() {
  # Split flags (anywhere) from positionals; cmd = first positional.
  local positionals=()
  while [ $# -ge 1 ]; do
    case "$1" in
      --cluster) CLUSTER="$2"; shift 2 ;;
      --name-prefix) NAME_PREFIX="$2"; shift 2 ;;
      --region) REGION="$2"; shift 2 ;;
      --timeout-seconds) TIMEOUT_SECONDS="$2"; shift 2 ;;
      --stop-grace-seconds) STOP_GRACE_SECONDS="$2"; shift 2 ;;
      -h|--help) usage ;;
      -*) die "unknown flag: $1" ;;
      *) positionals+=("$1"); shift ;;
    esac
  done
  [[ "$TIMEOUT_SECONDS" =~ ^[1-9][0-9]*$ ]] || die "--timeout-seconds must be a positive integer (got '${TIMEOUT_SECONDS}')"
  [[ "$STOP_GRACE_SECONDS" =~ ^[1-9][0-9]*$ ]] || die "--stop-grace-seconds must be a positive integer (got '${STOP_GRACE_SECONDS}')"

  local cmd="${positionals[0]:-}"
  if [ "${#positionals[@]}" -ge 1 ]; then
    set -- "${positionals[@]:1}"
  fi

  case "$cmd" in
    pre-deploy) cmd_pre_deploy ;;
    post-deploy) cmd_post_deploy ;;
    roll) cmd_roll "$@" ;;
    wait) cmd_wait "$@" ;;
    deploy) cmd_deploy "$@" ;;
    -h|--help|help|"") usage ;;
    *) die "unknown subcommand: ${cmd} (see --help)" ;;
  esac
}

main "$@"
