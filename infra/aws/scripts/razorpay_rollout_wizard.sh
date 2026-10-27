#!/usr/bin/env bash
# Razorpay rollout wizard (spec #333, ticket #339) — the operator-driven leg:
# account/KYC, TEST-key staging, webhook config, task-def apply, drill, go-live.
#
# The wizard NEVER touches money or infra without a typed confirmation. Every
# write step names exactly what it changes; every verify step is read-only.
# Values are captured into .env.aws-prod-d2.local (0600) and staged through
# populate_d2_secrets.sh — the same single-source path the front secret has
# always used.
#
# Usage:  ./scripts/razorpay_rollout_wizard.sh            # menu
#         ./scripts/razorpay_rollout_wizard.sh verify-boot # read-only check
set -euo pipefail

ENV_FILE="$(cd "$(dirname "$0")/../../.." && pwd)/.env.aws-prod-d2.local"
DASHBOARD="https://dashboard.razorpay.com"
WEBHOOK_URL="https://api.prossimatech.com/api/razorpay/webhook"
EVENTS="payment_link.paid,payment_link.cancelled,payment.failed,payment.captured,refund.processed,chargeback.created"
SECRET_NAME="prossima-prod-secret-front"
WORKTREE="$(cd "$(dirname "$0")/../../.." && pwd)"

hr() { printf '\n\033[1m== %s ==\033[0m\n' "$*"; }
note() { printf '   %s\n' "$*"; }
# NOTE: `ask` is often used inside $( ) — exit inside a substitution only
# exits the subshell, so callers using substitution MUST propagate failure
# (`x="$(ask ...)" || exit 1`), which every call site here does.
ask() {
  local r
  read -r -p "   $1 " r || { note "(EOF) exiting." >&2; exit 1; }
  printf '%s' "$r"
}
ask_secret() { # prompt -> non-empty value (propagates EOF)
  local v
  while :; do
    v="$(ask "$1")" || exit 1
    [[ -n "$v" ]] && break
    note "Empty value — try again (Ctrl-C to abort)."
  done
  printf '%s' "$v"
}
confirm_danger() {
  read -r -p "   TYPE '$1' to proceed: " REPLY
  [[ "$REPLY" == "$1" ]] || { note "Aborted (no match)."; exit 1; }
}
ensure_env_entry() { # key value -> replace or append in ENV_FILE
  # delete-then-append: sed replacement would corrupt values containing
  # '&' or '|' (key secrets / webhook secrets are not guaranteed clean).
  local key="$1" value="$2" tmp
  touch "$ENV_FILE" && chmod 600 "$ENV_FILE"
  tmp="$(mktemp)"
  grep -v "^${key}=" "$ENV_FILE" >"$tmp" || true
  printf '%s=%s\n' "$key" "$value" >>"$tmp"
  mv "$tmp" "$ENV_FILE" && chmod 600 "$ENV_FILE"
}

step_account() {
  hr "STEP 1 — Razorpay account + KYC (only-human)"
  note "Open: $DASHBOARD/accounts → Create account (or sign in)."
  note "Complete KYC with the business details — Razorpay must activate the"
  note "account before LIVE keys work. TEST mode works immediately."
  note "While you are there, confirm the ₹ pack prices (spec defaults:"
  note "₹2,499 Pro Pack / ₹9,999 Max Pack) — the catalog carries them."
  (xdg-open "$DASHBOARD" 2>/dev/null || wslview "$DASHBOARD" 2>/dev/null || true)
  [[ "$(ask 'Done? (y/N)')" == "y" ]] || note "Re-run this step when ready."
}

step_test_keys() {
  hr "STEP 2 — TEST keys → .env.aws-prod-d2.local"
  note "Dashboard → Settings → API Keys (TEST mode tab). Generate:"
  note "  Key ID (rzp_test_...)  +  Key Secret"
  note "Then Settings → Webhooks → Add New Webhook (TEST mode):"
  note "  URL:  $WEBHOOK_URL"
  note "  Events: $EVENTS"
  note "  → it shows a Webhook Secret; copy it."
  (xdg-open "$DASHBOARD" 2>/dev/null || wslview "$DASHBOARD" 2>/dev/null || true)
  note "Webhook facts (ticket #339): Razorpay delivers on ports 80/443"
  note "only - the ALB path complies; optionally allowlist Razorpay's"
  note "published webhook IPs in the security group."
  local kid ksec whsec
  kid="$(ask_secret 'RAZORPAY_KEY_ID (rzp_test_...):')" || exit 1
  ksec="$(ask_secret 'RAZORPAY_KEY_SECRET:')" || exit 1
  whsec="$(ask_secret 'RAZORPAY_WEBHOOK_SECRET:')" || exit 1
  [[ "$kid" == rzp_test_* ]] || { note "Expected a rzp_test_ key id for the drill window. Aborting (nothing written)."; exit 1; }
  ensure_env_entry "RAZORPAY_KEY_ID" "$kid"
  ensure_env_entry "RAZORPAY_KEY_SECRET" "$ksec"
  ensure_env_entry "RAZORPAY_WEBHOOK_SECRET" "$whsec"
  note "Captured (masked): ${kid} ($(( ${#kid} )) chars), key secret ${#ksec} chars, webhook secret ${#whsec} chars."
  note "Written to $ENV_FILE (0600). Next step stages them."
}

step_stage() {
  hr "STEP 3 — Stage keys into $SECRET_NAME"
  note "Runs populate_d2_secrets.sh — put-secret-value over the front family"
  note "(same single-source path as always; re-running creates a new version)."
  confirm_danger "STAGE"
  (cd "$WORKTREE" && ./infra/aws/scripts/populate_d2_secrets.sh)
  note "Staged. Masked read-back:"
  aws secretsmanager get-secret-value --secret-id "$SECRET_NAME" \
    --query SecretString --output text \
    | python3 -c 'import json,sys; d=json.load(sys.stdin); print("   KEY_ID:", d["RAZORPAY_KEY_ID"][:11]+"...", "KEY_SECRET:", str(len(d.get("RAZORPAY_KEY_SECRET","")))+" chars", "WEBHOOK:", str(len(d.get("RAZORPAY_WEBHOOK_SECRET","")))+" chars")'
  note "Window facts: RUNNING tasks are unaffected (secrets resolved at"
  note "launch); the transitional payload still carries the Stripe pair"
  note "(inert once unreferenced), so NEW launches of the OLD task-def"
  note "revisions keep booting. Run STEP 4 next — and until it lands,"
  note "the RAZORPAY trio is unreferenced (new defs don't exist yet either)"
  note "— no boot exposure in either direction. After STEP 4, new defs"
  note "require the trio (staged above)."
}

step_apply() {
  hr "STEP 4 — Task-def apply window (front family)"
  note "PREREQUISITE: STEP 3 must have run — after this apply, any front"
  note "launch requires the RAZORPAY trio in the secret. If STEP 3 has"
  note "not run, STOP here."
  note "The tf change (RAZORPAY in / STRIPE out) lands NOW — after this,"
  note "any front-family re-registration requires the trio (staged above)."
  note "Run from the infra dir with the operator env recipe:"
  note "  cd infra/aws && ./tf.sh plan -out=razorpay.plan"
  note "REVIEW THE PLAN: only the three front task-def revisions + their"
  note "services; enumerate 'terraform show -json razorpay.plan' against"
  note "that set (the standing no-stowaways rule), then:"
  note "  cd infra/aws && ./tf.sh apply razorpay.plan"
  confirm_danger "APPLY"
  note "Operator runs the plan/apply in their terminal (deploy role);"
  note "this wizard does not drive tf."
}

verify_boot() {
  hr "VERIFY — boot + running env (read-only)"
  note "1) Task-def revisions registered and tasks boot (front-api/-workers/-migrate):"
  note "     aws ecs list-task-definitions --family-prefix front- | tail -5"
  note "2) Running env carries the trio, Stripe absent (masked):"
  note "     aws ecs describe-task-definition --task-definition front-api | jq '.taskDefinition.containerDefinitions[0].secrets[].name'"
  note "3) env_check report: front logs on boot — RAZORPAY_* flagged"
  note "   (warn-only for rzp_test_ — the EXPECTED drill signal),"
  note "   no Stripe entries."
  note "4) healthz: curl -s https://api.prossimatech.com/api/healthz"
  note "Evidence → ticket #339. On green, #278 closes (its class is dead)."
}

step_drill() {
  hr "STEP 5 — Test-mode drill (end-to-end, real browser)"
  note "1) Flip the flag ON for ONE drill workspace: poke → Workspaces →"
  note "   your drill workspace → toggle_feature_flag:"
  note "   prepaid_packs_razorpay = on  (~3s cross-pod cache)"
  note "2) In that workspace: Settings → Subscription → Prepaid packs."
  note "3) Buy the Pro Pack (₹2,499 TEST): UPI test success or the test card."
  note "   The hosted page opens; pay; the section should show success"
  note "   WITHOUT refresh within ~60s (webhook → grant)."
  note "4) Verify the grant landed:"
  note "     workspace plan = PRO_PLAN_30 (30d), credit row started,"
  note "     Razorpay dashboard shows the test payment + webhook delivery 200."
  note "5) Failure drill: start a purchase, abandon it, start another —"
  note "   no stuck pending row (lazy sweep), no stuck UI state."
  note "Test-mode facts: 30-payment-link cap; not every instrument is"
  note "exercisable in test — record what you covered."
  [[ "$(ask 'Drill green? (y/N)')" == "y" ]] && note "Evidence → ticket #339."
}

step_golive() {
  hr "STEP 6 — GO-LIVE (live keys + global flag)"
  note "1) Dashboard → API Keys (LIVE mode): generate Key ID (rzp_live_...)"
  note "   + Secret. Webhooks (LIVE mode): same URL + events + secret."
  note "2) Replace the three values in $ENV_FILE (rzp_live_...)."
  local kid
  kid="$(ask 'LIVE RAZORPAY_KEY_ID (rzp_live_...):')"
  [[ "$kid" == rzp_live_* ]] || { note "Expected rzp_live_. Aborting."; exit 1; }
  ensure_env_entry "RAZORPAY_KEY_ID" "$kid"
  ensure_env_entry "RAZORPAY_KEY_SECRET" "$(ask 'LIVE RAZORPAY_KEY_SECRET:')"
  ensure_env_entry "RAZORPAY_WEBHOOK_SECRET" "$(ask 'LIVE RAZORPAY_WEBHOOK_SECRET:')"
  note "3) Stage: re-run STEP 3 (populate), then roll the front family so the"
  note "   running tasks pick up the live values:"
  note "     deploy_gate.sh deploy front-api front-workers"
  note "4) Flip the flag globally (poke → feature flag rollout, or per-"
  note "   workspace as you onboard)."
  note "5) One small REAL purchase, verify, refund it from the dashboard."
  note "6) Post evidence on #339 and close spec #333."
  note "A surviving rzp_test value here is the failure mode the env_check"
  note "probe exists to surface — verify-boot shows it loudly."
  note ""
  note "$ENV_FILE now carries LIVE payment secrets — keep it 0600 and"
  note "exclude it from backups/sync."
}

menu() {
  hr "Razorpay rollout wizard (#339) — pick a step"
  note " 1) Account + KYC            2) TEST keys capture"
  note " 3) Stage keys               4) Task-def apply window"
  note " v) verify-boot (read-only)  5) Test-mode drill"
  note " 6) GO-LIVE                  q) quit"
  local step
  step="$(ask 'Step:')" || exit 0
  case "$step" in
    1) step_account ;;
    2) step_test_keys ;;
    3) step_stage ;;
    4) step_apply ;;
    v|V) verify_boot ;;
    5) step_drill ;;
    6) step_golive ;;
    q|Q) exit 0 ;;
    *) note "Unknown step." ;;
  esac
}

case "${1:-menu}" in
  verify-boot) verify_boot ;;
  *) while true; do menu; done ;;
esac
