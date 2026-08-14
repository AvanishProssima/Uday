#!/usr/bin/env bash
# Prossima AWS foundation — Terraform runner.
# Assumes the deploy role, bootstraps the S3+DDB backend if missing, then runs
# init -> plan -> apply. Idempotent: safe to re-run.
#
# Usage:
#   ./tf.sh plan      # plan only (review before applying)
#   ./tf.sh apply     # plan + apply (prompts yes)
#   ./tf.sh plan -destroy   # plan a destroy (review)
#   ./tf.sh destroy   # plan -destroy + apply (destroys everything!)
#
# Cost note: enable_nat_gateway=false in terraform.tfvars for the first apply.
set -euo pipefail

ROLE_ARN="arn:aws:iam::372303522230:role/ProssimaWorkspacesAdminRole"
BACKEND_BUCKET="prossima-aws-tfstate"
BACKEND_TABLE="prossima-aws-tfstate-lock"
REGION="ap-southeast-2"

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
echo "→ Checking backend bucket + lock table ..."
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

if ! aws dynamodb describe-table --table-name "$BACKEND_TABLE" >/dev/null 2>&1; then
  echo "  lock table missing — creating $BACKEND_TABLE"
  aws dynamodb create-table \
    --table-name "$BACKEND_TABLE" \
    --attribute-definitions AttributeName=LockID,AttributeType=S \
    --key-schema AttributeName=LockID,KeyType=HASH \
    --billing-mode PAY_PER_REQUEST \
    --region "$REGION" >/dev/null
  echo "  ✓ table created"
else
  echo "  ✓ lock table exists"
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
  apply)
    shift || true
    echo "→ terraform plan (review, then apply) ..."
    terraform apply -input=false "$@"
    ;;
  destroy)
    shift || true
    echo "⚠  DESTROY requested. This tears down ALL resources."
    read -r -p "Type DESTROY to confirm: " ans
    [ "$ans" = "DESTROY" ] || { echo "Aborted."; exit 1; }
    terraform destroy -input=false "$@"
    ;;
  *)
    echo "Usage: $0 {init|plan|apply|destroy} [extra terraform args]"
    exit 2
    ;;
esac
