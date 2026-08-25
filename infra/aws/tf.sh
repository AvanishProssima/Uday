#!/usr/bin/env bash
# Prossima AWS foundation — Terraform runner.
# Assumes the deploy role, bootstraps the S3 backend if missing, then runs
# init -> plan -> apply. Idempotent: safe to re-run.
#
# State locking is S3-NATIVE (backend use_lockfile=true, Terraform >= 1.10) —
# no DynamoDB lock table. The legacy prossima-aws-tfstate-lock table (created
# by the B1 bootstrap, deprecated 2026-08-18) is ORPHANED and safe to delete:
#   aws dynamodb delete-table --table-name prossima-aws-tfstate-lock --region ap-southeast-2
#
# Usage:
#   ./tf.sh plan      # plan only (review before applying)
#   ./tf.sh apply     # plan + apply (prompts yes) — REFUSED untargeted while
#                     # the temporal park-list below is live (see the guard)
#   ./tf.sh plan -destroy   # plan a destroy (review)
#   ./tf.sh destroy   # plan -destroy + apply (destroys everything!)
#   ./tf.sh output -raw <name>   # read one output (remote state needs the
#                                 # assumed role - same as plan/apply)
#
# Cost note: enable_nat_gateway=false in terraform.tfvars for the first apply.
set -euo pipefail

ROLE_ARN="arn:aws:iam::372303522230:role/ProssimaWorkspacesAdminRole"
BACKEND_BUCKET="prossima-aws-tfstate"
REGION="ap-southeast-2"

# --- Temporal park-list (fail-loud mutation guard) --------------------------
# THE single source of truth for the standing "targeted applies only" rule.
# These resources are PARKED until PR #84 merges: the live temporal task def
# (operator-registered with Datadog/FireLens) differs from the committed TF
# shape, and an UNTARGETED apply PUTs the 2-statement execution-role policy
# back - re-breaking the service exactly as on 2026-08-20 (the drift plan's
# only 2 changes are these two addresses; audit O2/L3).
# While this list is non-empty, untargeted `apply`/`destroy` are refused.
# When #84 merges and an apply has re-synced the live shape, DELETE the
# entries - an empty list disables the guard entirely.
# EMPTIED 2026-08-25: PR #84 merged (8e414ca) and its convergence apply
# ran - the temporal shape (FireLens task + managed group + secret-backed
# key + 3-statement policy) is now the config-of-record and the drift is
# gone. An empty list disables the guard entirely.
PARKED_RESOURCES=()

# Refuse untargeted mutating actions while the park-list is live. Targeted
# invocations (any -target arg) are the documented safe path; the operator
# break-glass is TF_ALLOW_UNTARGETED=1.
guard_untargeted_mutations() {
  local action="$1"
  shift

  # One override knob, honored everywhere it is mentioned below.
  if [ "${TF_ALLOW_UNTARGETED:-0}" = "1" ]; then
    echo "⚠  TF_ALLOW_UNTARGETED=1 — '$action' ALLOWED despite the park-list."
    return 0
  fi

  local args=("$@")
  local has_target=0
  local has_plan_file=0
  local i arg address

  # A -target arg means a deliberate scoped invocation; a saved-plan file
  # (README runbook flow: `./tf.sh apply refresh.tfplan`, plan built
  # targeted) is also a prepared action - warned below, not blocked. But
  # targeting a PARKED address directly is the exact mutation this guard
  # exists to stop: refuse it regardless.
  for ((i = 0; i < ${#args[@]}; i++)); do
    arg="${args[$i]}"
    case "$arg" in
      -target=* | --target=*)
        has_target=1
        address="${arg#*-target=}"
        for parked in "${PARKED_RESOURCES[@]}"; do
          if [ "$address" = "$parked" ]; then
            echo "FATAL: '$action' targets parked resource $address — refused." >&2
            echo "        $address is parked until PR #84 merges (an apply PUTs the" >&2
            echo "        2-statement role policy back and re-breaks temporal, 2026-08-20)." >&2
            echo "        Operator break-glass: TF_ALLOW_UNTARGETED=1 ./tf.sh $action" >&2
            exit 1
          fi
        done
        ;;
      -target | --target)
        has_target=1
        if ((i + 1 < ${#args[@]})); then
          address="${args[$((i + 1))]}"
          for parked in "${PARKED_RESOURCES[@]}"; do
            if [ "$address" = "$parked" ]; then
              echo "FATAL: '$action' targets parked resource $address — refused." >&2
              echo "        Operator break-glass: TF_ALLOW_UNTARGETED=1 ./tf.sh $action" >&2
              exit 1
            fi
          done
        fi
        ;;
      *.tfplan) has_plan_file=1 ;;
    esac
  done

  if [ "$has_target" = "1" ] || [ "$has_plan_file" = "1" ]; then
    if [ "$has_plan_file" = "1" ] && [ "$has_target" = "0" ]; then
      echo "⚠  Saved-plan apply: verify the plan was built targeted (no park-list mutations)."
    fi
    return 0
  fi

  echo "FATAL: untargeted '$action' refused — the temporal park-list is live:" >&2
  printf '        - %s\n' "${PARKED_RESOURCES[@]}" >&2
  cat >&2 <<MSG
        An untargeted apply PUTs the 2-statement temporal role policy back and
        re-breaks the service (2026-08-20 incident). Either:
          - target your changes explicitly:  ./tf.sh apply -target=<address>
          - apply a saved targeted plan:     ./tf.sh apply <name>.tfplan
          - resolve the park (merge #84, apply, then empty the list in tf.sh)
          - operator break-glass:             TF_ALLOW_UNTARGETED=1 ./tf.sh $action
MSG
  exit 1
}

cd "$(dirname "$0")"

# --- Assume the deploy role (silent — creds never printed) -----------------
echo "→ Assuming $ROLE_ARN ..."
CRED_JSON=$(aws sts assume-role \
  --role-arn "$ROLE_ARN" \
  --role-session-name prossima-tf \
  --query 'Credentials.[AccessKeyId,SecretAccessKey,SessionToken]' \
  --output text)
export AWS_ACCESS_KEY_ID=$(echo "$CRED_JSON" | cut -f1)
export AWS_SECRET_ACCESS_KEY=$(echo "$CRED_JSON" | cut -f2)
export AWS_SESSION_TOKEN=$(echo "$CRED_JSON" | cut -f3)
export AWS_REGION="$REGION"

# Sanity: confirm we landed in the management account.
ACCT=$(aws sts get-caller-identity --query Account --output text)
if [ "$ACCT" != "372303522230" ]; then
  echo "FATAL: expected account 372303522230, landed in $ACCT. Aborting." >&2
  exit 1
fi
echo "✓ Landed in account $ACCT as $(aws sts get-caller-identity --query Arn --output text)"

# --- Bootstrap the backend if it doesn't exist (idempotent) -----------------
# Bucket only: locking is S3-native (use_lockfile) — nothing else to create.
echo "→ Checking backend bucket ..."
if ! aws s3api head-bucket --bucket "$BACKEND_BUCKET" 2>/dev/null; then
  echo "  bucket missing — creating $BACKEND_BUCKET"
  aws s3api create-bucket \
    --bucket "$BACKEND_BUCKET" \
    --region "$REGION" \
    --create-bucket-configuration LocationConstraint="$REGION"
  aws s3api put-bucket-versioning --bucket "$BACKEND_BUCKET" \
    --versioning-configuration Status=Enabled
  aws s3api put-bucket-encryption --bucket "$BACKEND_BUCKET" \
    --server-side-encryption-configuration \
      '{"Rules":[{"ApplyServerSideEncryptionByDefault":{"SSEAlgorithm":"AES256"}}]}'
  echo "  ✓ bucket created (versioned, SSE-AES256)"
else
  echo "  ✓ bucket exists"
fi

# --- Terraform init --------------------------------------------------------
echo "→ terraform init ..."
terraform init -input=false

# --- Dispatch --------------------------------------------------------------
case "${1:-apply}" in
  init)
    echo "✓ init done."
    ;;
  plan)
    shift || true
    echo "→ terraform plan $* ..."
    terraform plan -input=false "$@"
    ;;
  output)
    # Remote-state reads need the deploy role just like plan/apply (review
    # finding P1, PR #82: raw `terraform output` outside tf.sh has no creds).
    shift || true
    echo "→ terraform output $* ..."
    terraform output "$@"
    ;;
  apply)
    shift || true
    guard_untargeted_mutations apply "$@"
    echo "→ terraform plan (review, then apply) ..."
    terraform apply -input=false "$@"
    ;;
  destroy)
    shift || true
    guard_untargeted_mutations destroy "$@"
    echo "⚠  DESTROY requested. This tears down ALL resources."
    read -r -p "Type DESTROY to confirm: " ans
    [ "$ans" = "DESTROY" ] || { echo "Aborted."; exit 1; }
    terraform destroy -input=false "$@"
    ;;
  *)
    echo "Usage: $0 {init|plan|apply|destroy|output} [extra terraform args]"
    exit 2
    ;;
esac
