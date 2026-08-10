# AWS Infrastructure — Terraform

Terraform for the ProssimaAI AWS production deployment (ap-southeast-2).
Tracks Phase B (WS-0 foundation) onward of the AWS cutover.

## Layout

```
infra/aws/
├── backend.tf        # S3 backend + DynamoDB lock (bootstrap separately — see below)
├── versions.tf       # provider pins + terraform version
├── variables.tf      # all inputs (region, project, az count, cidr, org ids, github ids, ...)
├── locals.tf         # derived names/tags
├── kms.tf            # CMK used for S3, CloudTrail, ECR, logs
├── vpc.tf            # VPC, 3-AZ pub/private subnets, IGW, NAT, VPC endpoints
├── cloudtrail.tf     # org trail → S3
├── account.tf        # root MFA detection (Config) + account password policy
├── ecr.tf            # 7 ECR repos + lifecycle + registry scanning + GitHub OIDC build role
├── outputs.tf        # exported ids (vpc, subnets, kms, etc.)
└── terraform.tfvars  # per-env values (gitignored in prod; committed here for v1)
```

## Why in-repo

The AWS Terraform lives in this app monorepo (`infra/aws/`) rather than a
separate `dust-aws-infra` workspace. The decision, rationale, and revisit
trigger are recorded in [ADR-001](../../Production%20Grade/ADR-001-aws-infra-in-monorepo.md).
Short version: the downstream phases (B2/B3/B4) already stack on `infra/aws/`,
and one repo gives a single CI/PR flow; separation is deferred until
multi-account or regulated-environment isolation forces it.

## ECR & GitHub OIDC (B3)

`ecr.tf` provisions the image registry that B4's `build-aws.yml` pushes to and
Phase D's ECS tasks pull from.

- **7 repositories** under `dust/*`: `front-api`, `front-workers`, `core`,
  `connectors`, `oauth`, `egress-proxy`, `litellm`. SSE-KMS with the foundation
  CMK; account-wide ENHANCED scan-on-push.
- **Tag mutability** = `IMMUTABLE_WITH_EXCLUSION` (AWS provider v6): every tag
  is tamper-proof except the rolling `latest`, which is the only overwritable
  tag (re-pushed each main build).
- **Lifecycle policy**: expire untagged images > 7 days, then keep the 30 most
  recent images (any tag). The catch-all count floor covers semver, `sha-…`,
  and bare-SHA tags uniformly.
- **GitHub OIDC build role** (`<prefix>-gha-build-aws`): assumable with no
  long-lived keys. The trust policy matches the exact OIDC `:sub` in the new
  immutable-ID format (`repo:<owner_id>@<repo_id>:ref:refs/heads/main`) and
  requires `job_workflow_ref` to equal `build-aws.yml`. Push rights are scoped
  to the 7 repo ARNs only; no `kms:Decrypt` (ECR SSE-KMS uses internal grants).

### Operator verification steps (prerequisites for the OIDC trust)

These live outside Terraform and must be done once before `terraform apply`:

1. **Capture the GitHub owner/repo IDs** and set them as `github_owner_id` /
   `github_repo_id` in `terraform.tfvars`:
   ```bash
   gh api repos/prossima-ai/Beta-App-ProssimaAI --jq '{owner:.owner.id, repo:.id}'
   ```
2. **Confirm the repo emits the new immutable-ID subject** (default for repos
   created after 2026-07-15). Add `id-token: write` + `permissions:` to a
   throwaway workflow, capture a live token from a run, and verify `:sub`
   matches `repo:<owner_id>@<repo_id>:ref:refs/heads/main`. If the repo still
   emits the classic `repo:owner/repo:ref` form, switch
   `local.github_oidc_sub` back to the name form.
3. **Configure the GitHub OIDC subject template to include
   `job_workflow_ref`** (org or repo setting). Without it, the
   `StringLike` condition in the trust policy never matches and the role
   becomes unassumable. This is the known dependency on B4's workflow existing.


## Bootstrap (one-time, operator-run)

The S3 backend + DynamoDB lock must exist *before* `terraform init` can use them.
They cannot manage themselves. Create them with the bootstrap bucket module:

```bash
# 1. One-time: create the tfstate bucket + lock table.
aws s3api create-bucket \
  --bucket prossima-aws-tfstate \
  --region ap-southeast-2 \
  --create-bucket-configuration LocationConstraint=ap-southeast-2
aws s3api put-bucket-versioning --bucket prossima-aws-tfstate \
  --versioning-configuration Status=Enabled
aws s3api put-bucket-encryption --bucket prossima-aws-tfstate \
  --server-side-encryption-configuration \
    '{"Rules":[{"ApplyServerSideEncryptionByDefault":{"SSEAlgorithm":"AES256"}}]}'
aws dynamodb create-table \
  --table-name prossima-aws-tfstate-lock \
  --attribute-definitions AttributeName=LockID,AttributeType=S \
  --key-schema AttributeName=LockID,KeyType=HASH \
  --billing-mode PAY_PER_REQUEST \
  --region ap-southeast-2
```

Then:

```bash
cd infra/aws
terraform init      # uses backend.tf (S3 + DynamoDB)
terraform plan      # must be clean before any apply
terraform apply
```

## Verification

- `terraform fmt -check -recursive` — formatting
- `terraform validate` — syntax + provider schema (no AWS creds needed for init-free validate of pure-HCL, but `terraform init` downloads providers)
- `terraform plan` — operator-run in the real account; DoD is *clean, no unexpected diff*

### Pre-production gate: root MFA

There is no first-class Terraform resource that *enforces* MFA on the root
account — root credentials are not accessible to the provider, so Terraform
can only **detect** (via the `AWS Config` `iam-root-mfa-enabled` rule, see
`account.tf`), not enforce. Enablement is an operator step that must run
before production go-live:

```bash
# 1. Enable root MFA (virtual MFA) via the AWS console root account, then verify:
aws iam get-account-summary --query SummaryMap.AccountMFAEnabled
# Expected: 1   (anything else = not compliant; the Config rule will flag it)
```

This is a hard pre-production gate: do not promote until `AccountMFAEnabled = 1`.

## Cost

Ballpark monthly spend for v1 (ap-southeast-2, single account). Marked **(added)**
where this PR goes beyond issue #2's original scope.

| Item | Estimate | Note |
|---|---|---|
| S3 VPC interface endpoints (6) | ~$7/mo each ≈ **$42/mo** | `ecr.api`, `ecr.dkr`, `sts`, `secretsmanager`, `logs`, `monitoring` **(added: monitoring endpoint)** |
| AWS Config | **~$2/region + $0.003/configuration-item** | Recorder + managed rules **(added beyond issue #2)** |
| CloudTrail Insights | metered on anomalous API volume | **(added)**; base management-event trail is free |
| CloudTrail S3 storage | trivial for v1 | lifecycle expires at `cloudtrail_s3_retention_days` (365d default) |
| Foundation KMS CMK | **$1/mo** + negligible per-request | one key, shared across services |
| NAT Gateways (3) | **~$32/mo each ≈ $96/mo** + $0.045/GB | set `enable_nat_gateway = false` to skip in scratch accounts |

**Added scope beyond issue #2:** AWS Config, the `monitoring` VPC endpoint, and
CloudTrail Insights. The dominant fixed cost is the 6 interface endpoints (~$42)
+ 3 NAT gateways (~$96); Config and Insights are small unless the account is
noisy. The full estimate is also summarized in the PR description.

## Region

`ap-southeast-2` (Sydney). Single-region for v1 (Phase D TICKET-D6 makes
`isMainRegion()` true for this region).
