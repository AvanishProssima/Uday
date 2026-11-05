# AWS Infrastructure — Terraform

Terraform for the ProssimaAI AWS production deployment (ap-southeast-2).
Tracks Phase B (WS-0 foundation) onward of the AWS cutover.

## Layout

```
infra/aws/
├── versions.tf       # provider pins + terraform version + S3 backend (native use_lockfile — bootstrap separately, see below)
├── variables.tf      # all inputs (region, project, az count, cidr, org ids, github ids, ...)
├── locals.tf         # derived names/tags
├── kms.tf            # CMK used for S3, CloudTrail, ECR, logs
├── vpc.tf            # VPC, 3-AZ pub/private subnets, IGW, NAT, VPC endpoints
├── cloudtrail.tf     # org trail → S3
├── account.tf        # root MFA detection (Config) + account password policy
├── ecr.tf            # ECR repos (one per image component, see local.ecr_repositories) + lifecycle + registry scanning + GitHub OIDC build role
├── rds.tf            # Phase C1: prod RDS fresh-create (primary + replica + force_ssl)
├── elasticache.tf    # Phase C2: two single-node Redis replication groups since #273 (REDIS_URI + REDIS_CACHE_URI)
├── s3.tf             # Phase C6: 9 app S3 buckets (versioned, SSE-KMS+bucket keys, TLS-only) + front task policy
├── opensearch.tf     # Phase C3: OpenSearch domain (FGAC master user, CMK, VPC-only, Multi-AZ)
├── qdrant.tf         # Phase C4: Qdrant 2-node cluster on EC2 (authenticated, pinned IPs, EBS + AWS Backup)
├── temporal.tf       # Phase C5: self-hosted Temporal on ECS (own RDS; SQL visibility in temporal_visibility since #274)
├── alarms.tf         # Phase D7: SNS alerts topic, 17 metric alarms, essential-exit EventBridge page, temporal readiness canary
├── budget.tf         # Oct 2026 cost program (#313): gross-spend budget, $1,200 actual+forecast → alerts SNS (credits excluded)
├── route53.tf        # D1: app.prossimatech.com zone (DORMANT) + ACM certs — app-family (ISSUED, SAN set FROZEN) + dedicated connectors.prossimatech.com (08-29)
├── alb.tf            # D1: public ALB — TLS 443 (default app cert + connectors cert via SNI listener_certificate), 80→443 redirect, front-api target group, access logs
├── outputs.tf        # exported ids (vpc, subnets, kms, rds endpoints, etc.)
├── terraform.tfvars  # per-env values (gitignored in prod; committed here for v1)
├── tf.sh             # operator wrapper: assumes the deploy role, then runs terraform
├── lambda/           # C5 rotation-redeploy Lambda + D7 temporal canary (EventBridge → probe/page)
└── scripts/          # operator helpers (init-app-databases.sql, qdrant-smoke.sh, qdrant-user-data.sh.tftpl, deploy_gate.sh, test_*)
```

## Public topology (current)

- **SPA** — `https://uday.prossimatech.com` (renamed from
  `app.prossimatech.com` on 2026-09-19): Hostinger static hosting, uploaded
  as tarballs built from `front-spa` (`.htaccess` rides in the build; see
  AGENTS.md). The old `app.*` Hostinger website stays up during the
  transition; CORS (`front/config/cors.ts`) keeps both origins until it is
  retired.
- **API** — `https://api.prossimatech.com` (ALB → front-api; unchanged by
  the rename — the WorkOS callback redirect_uri is API-origin and needs no
  WorkOS dashboard change).
- Hostnames are single-sourced in `ecs_app.tf`: `local.app_hostname` (SPA)
  and `local.public_urls` — the rename is a one-local change plus the SPA
  rebuild (`NEXT_PUBLIC_UDAY_APP_URL` is baked into the bundle via
  `.github/configs/us-central1/.env.prossima`).

## Why in-repo

The AWS Terraform lives in this app monorepo (`infra/aws/`) rather than a
separate `uday-aws-infra` workspace. The decision, rationale, and revisit
trigger are recorded in [ADR-001](../../Production%20Grade/ADR-001-aws-infra-in-monorepo.md).
Short version: the downstream phases (B2/B3/B4) already stack on `infra/aws/`,
and one repo gives a single CI/PR flow; separation is deferred until
multi-account or regulated-environment isolation forces it.

## ECR & GitHub OIDC (B3)

`ecr.tf` provisions the image registry that B4's `build-aws.yml` pushes to and
Phase D's ECS tasks pull from.

- **10 repositories** under `uday/*`: `front-api`, `front-workers`, `core`,
  `connectors`, `oauth`, `egress-proxy`, `litellm`, `tika`, `web-session`,
  `datadog-agent` (the DBM thin build, spec #283). SSE-KMS with the foundation
  CMK; account-wide scan-on-push at **BASIC** (Oct 2026 #269: ENHANCED's
  per-image Inspector billing outpaced the risk while the lifecycle deletes
  layers within days; flip back when compliance demands deep CVE coverage).
- **Tag mutability** = `IMMUTABLE_WITH_EXCLUSION` (AWS provider v6): every tag
  is tamper-proof except the rolling `latest`, which is the only overwritable
  tag (re-pushed each main build).
- **Lifecycle policy**: expire untagged images > 7 days, then keep the **8**
  most recent images (any tag; 30 → 8 Oct 2026 #309 — 11 repos × 30 fat images
  was 117GB). The catch-all count floor covers semver, `sha-…`, and bare-SHA
  tags uniformly. CAVEAT (#249 class): ECS pins digests at task-def
  registration; a def older than 8 newer pushes must be re-registered before
  any relaunch.
- **GitHub OIDC build role** (`<prefix>-gha-build-aws`): assumable with no
  long-lived keys. The trust policy matches the exact OIDC `:sub` in the new
  immutable-ID format (`repo:<owner_id>@<repo_id>:ref:refs/heads/main`) and
  requires `job_workflow_ref` to equal `build-aws.yml`. Push rights are scoped
  to the `local.ecr_repositories` ARNs only (count-free on purpose — the list is
  derived, prose numbers rot); no `kms:Decrypt` (ECR SSE-KMS uses internal grants).

### Operator verification steps (prerequisites for the OIDC trust)

These live outside Terraform and must be done once before `terraform apply`:

1. **Capture the GitHub owner/repo IDs** and set them as `github_owner_id` /
   `github_repo_id` in `terraform.tfvars`:
   ```bash
   gh api repos/prossima-ai/Beta-App-ProssimaAI --jq '{owner:.owner.id, repo:.id}'
   ```
2. **Verify the emitted subject with a live token before trusting any assumed
   format.** Add `id-token: write` + `permissions:` to a throwaway workflow,
   mint a token, and print its claims (never the token). This repo (created
   after 2026-07-15) emits the **interleaved** immutable-ID form —
   `repo:<owner_login>@<owner_id>/<repo_name>@<repo_id>:ref:refs/heads/main`
   — captured live 2026-08-17 (run 32035786079). `local.github_oidc_sub` in
   `ecr.tf` must byte-match it; the bare `repo:<owner_id>@<repo_id>` form
   first assumed there made the role unassumable (`sts:AssumeRoleWithWebIdentity`
   NotAuthorized on every component build).
3. ~~Configure the GitHub OIDC subject template to include `job_workflow_ref`~~
   **Not needed** — the claim is present natively in GitHub's OIDC token
   (verified in the same live capture); the earlier note was wrong.


## Bootstrap (one-time, operator-run)

The S3 backend must exist *before* `terraform init` can use it — it cannot
manage itself. **State locking is S3-native** (`use_lockfile = true` in
`versions.tf`, Terraform ≥ 1.10): Terraform writes lock objects into the
state bucket; there is no lock table to create. (The B1-era
`prossima-aws-tfstate-lock` DynamoDB table is orphaned since the switch —
safe to delete: `aws dynamodb delete-table --table-name
prossima-aws-tfstate-lock --region ap-southeast-2`.)

```bash
# 1. One-time: create the tfstate bucket.
aws s3api create-bucket \
  --bucket prossima-aws-tfstate \
  --region ap-southeast-2 \
  --create-bucket-configuration LocationConstraint=ap-southeast-2
aws s3api put-bucket-versioning --bucket prossima-aws-tfstate \
  --versioning-configuration Status=Enabled
aws s3api put-bucket-encryption --bucket prossima-aws-tfstate \
  --server-side-encryption-configuration \
    '{"Rules":[{"ApplyServerSideEncryptionByDefault":{"SSEAlgorithm":"AES256"}}]}'
```

Then:

```bash
cd infra/aws
terraform init      # uses the S3 backend in versions.tf (native locking)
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
| S3 VPC interface endpoints (2) | ~$7.3/mo per ENI × 3 AZ × 2 ≈ **$44/mo** | `ecr.api`, `ecr.dkr` only since the Oct 2026 prune (#270) — was 6 × 3 ENIs ≈ $132/mo — ~$88/mo saved (#270). ECR stays on endpoints: ~$0.01/GB processing vs the NAT's $0.045/GB, and image layers are the only GB-scale traffic. Restore an entry in `vpc.tf`'s `interface_endpoints` to re-provision. |
| AWS Config | **~$2/region + $0.003/configuration-item** | Recorder + managed rules **(added beyond issue #2)** |
| CloudTrail Insights | metered on anomalous API volume | **(added)**; base management-event trail is free |
| CloudTrail S3 storage | trivial for v1 | lifecycle expires at `cloudtrail_s3_retention_days` (365d default) |
| Foundation KMS CMK | **$1/mo** + negligible per-request | one key, shared across services |
| NAT Gateway (1) | **~$33/mo hours + ~$3.6 EIP + $0.045/GB** since Oct 2026 (#271; was 3 ≈ $110/mo — ~$73/mo saved) | `nat_gateway_count = 1`: all private subnets route to nat[0]; cross-AZ transfer to reach it bills ~$0.01/GB (negligible for API chatter — the accepted trade; arithmetic in the variable). Two-step staging when changing the count — see the variable description. `enable_nat_gateway = false` skips in scratch accounts. |

**Added scope beyond issue #2:** AWS Config, CloudTrail Insights (the
`monitoring` VPC endpoint was added then pruned Oct 2026, #270). Post-Oct-2026
fixed network cost is 2 interface endpoints (~$44) + 1 NAT (~$37 incl. EIP); Config and
Insights are small unless the account is noisy. The full estimate is also
summarized in the PR description.

## Region

`ap-southeast-2` (Sydney). Single-region for v1 (Phase D TICKET-D6 makes
`isMainRegion()` true for this region).

## Phase C1 — Production RDS (fresh-create, Path A)

`rds.tf` provisions a **brand-new, empty** production Postgres in the foundation
VPC (Path A). It does **not** snapshot/restore the throwaway — the earlier plan
(Path B) broke on a cross-account gap (the throwaway lives in a different
account, encrypted with AWS's un-shareable default key) and carried no data
worth preserving. Fresh-create sidesteps both problems and yields a clean
migration ledger.

The primary is Multi-AZ (synchronous standby), encrypted to the foundation CMK,
with the `rds.force_ssl = 1` parameter group. A read replica in a second AZ
feeds the 4 `*_READ_REPLICA_URI`. Engine version / allocated storage / storage
type are declared (Path A creates, so nothing is inherited). The master password
is RDS/Secrets-Manager-managed (`manage_master_user_password`), so no secret is
ever written to Terraform state.

### Pre-apply (operator — apply is gated on the B2 verdict, issue #3)

1. **Engine version:** pin a Postgres **16.x** in `db_engine_version` (required —
   no default). List the available 16.x minors:
   ```bash
   aws rds describe-db-engine-versions --engine postgres \
     --query 'DBEngineVersions[].DBEngineVersion' --output text | tr '\t' '\n' | grep '^16'
   ```
2. **`terraform plan`** must be clean (no unexpected diff) before apply.

### Operator steps (after `terraform apply`)

The TF runner (laptop) cannot reach a private RDS — the instance sits in private
subnets with no internet-gateway route, so flipping `publicly_accessible` is no
help (RDS cannot get a public IP without an IGW route in the subnet). Reach it
instead via an **SSM Session Manager bastion**: a throwaway EC2 in a **public**
subnet that talks to SSM over the internet (outbound, via the IGW) and to the
RDS over the VPC-internal 5432 (allowed by `aws_security_group.rds`). No new VPC
endpoints and no inbound port are needed; terminate the EC2 when done. (If you
prefer the bastion in a private subnet, add `ssm` + `ssmmessages` +
`ec2messages` interface endpoints to `vpc.tf` instead.)

**One-off bastion** (run once, delete after init):
```bash
# 0. Prereq: a dedicated EC2 instance profile for SSM. EC2 requires an instance
#    profile whose role is trusted by `ec2.amazonaws.com` — an ECS task role
#    (trusted by `ecs-tasks.amazonaws.com`) CANNOT be passed to
#    `--iam-instance-profile`, so do NOT reuse the Phase-D2 ECS task role here.
#    Create one once (no key pair or inbound rule is needed — Session Manager
#    uses an outbound connection to the SSM service):
aws iam create-role --role-name prossima-ssm-bastion \
  --assume-role-policy-document '{"Version":"2012-10-17","Statement":[{"Effect":"Allow","Principal":{"Service":"ec2.amazonaws.com"},"Action":"sts:AssumeRole"}]}'
aws iam attach-role-policy --role-name prossima-ssm-bastion \
  --policy-arn arn:aws:iam::aws:policy/AmazonSSMManagedInstanceCore
aws iam create-instance-profile --instance-profile-name prossima-ssm-bastion
aws iam add-role-to-instance-profile --instance-profile-name prossima-ssm-bastion --role-name prossima-ssm-bastion

# 1. Launch a small Amazon Linux 2023 instance in a PUBLIC subnet, enrolled in
#    SSM (~2-4 min to come online). Use the STANDARD al2023-ami-kernel-default
#    AMI, NOT the *minimal* variant — minimal does NOT ship amazon-ssm-agent
#    (verified live 2026-08-15: boots in 8s, cloud-init clean, SSM never
#    registers). The earlier al2023-ami-x86_64-minimal parameter path also
#    does not exist.
BASTION_ID=$(aws ec2 run-instances \
  --image-id $(aws ssm get-parameter --name /aws/service/ami-amazon-linux-latest/al2023-ami-kernel-default-x86_64 --query 'Parameter.Value' --output text) \
  --instance-type t3.micro \
  --subnet-id <a_public_subnet_id> \
  --iam-instance-profile Name=prossima-ssm-bastion \
  --tag-specifications 'ResourceType=instance,Tags=[{Key=Name,Value=prossima-c1-init-bastion}]' \
  --query 'Instances[0].InstanceId' --output text)

# 2. Port-forward the RDS endpoint to a local port through SSM (15432, NOT
#    5432 — the local Docker postgres binds 0.0.0.0:5432 and would swallow
#    the connections):
aws ssm start-session --target "$BASTION_ID" \
  --document-name AWS-StartPortForwardingSessionToRemoteHost \
  --parameters '{"host":["<rds_primary_address>"],"portNumber":["5432"],"localPortNumber":["15432"]}'

# 3. In another shell, fetch the RDS-managed master password and init the DBs:
MASTER_PW=$(aws secretsmanager get-secret-value \
  --secret-id <rds_master_password_secret_arn> \
  --query 'SecretString' --output text | jq -r .password)
PROSSIMA_APP_PASSWORD="<generate a strong password>"
PGPASSWORD="$MASTER_PW" psql -X -v ON_ERROR_STOP=1 \
  -h localhost -p 5432 -U postgres -d postgres \
  -v app_password="$PROSSIMA_APP_PASSWORD" \
  -f infra/aws/scripts/init-app-databases.sql

# 4. Run migrations THROUGH THE TUNNEL. The session in step 2 forwards the
#    private RDS to a LOCAL port — use a port OTHER than 5432 if the local
#    Docker postgres runs (it binds 0.0.0.0:5432 and silently swallows the
#    tunnel's connections; verified live 2026-08-15). Override each DSN to the
#    local port for the run, using the prossima_app role created in step 3.
#
#    ⚠ DO NOT put sslmode= in the DSN (verified live 2026-08-15): the runner
#    feeds ONE DSN to TWO consumers. Node pg-connection-string maps
#    sslmode=require → verify-full (fails: no RDS CA + hostname mismatch
#    through the tunnel), while libpq psql rejects Node-only params like
#    uselibpqcompat. With NO sslmode param, both layers do the right thing:
#    the app's Sequelize layer adds dialectOptions.ssl itself (DB_SSL default
#    = encrypt/no-verify), and libpq defaults to `prefer` (negotiates SSL
#    because RDS has force_ssl=1). This mirrors prod .env, which carries no
#    sslmode either:
PW="$PROSSIMA_APP_PASSWORD"   # set in step 3
FRONT_DATABASE_URI="postgresql://prossima_app:${PW}@localhost:15432/uday_front" \
  npm -w front run migration:apply
CONNECTORS_DATABASE_URI="postgresql://prossima_app:${PW}@localhost:15432/uday_connectors" \
  npm -w connectors run migration:apply
CORE_DATABASE_URI="postgresql://prossima_app:${PW}@localhost:15432/uday_api" \
OAUTH_DATABASE_URI="postgresql://prossima_app:${PW}@localhost:15432/uday_oauth" \
  ( cd core && cargo run --bin init_db )
# then verify: SHOW ssl = on; tables present in each DB.
# NOTE: the runner prints failed psql command lines INCLUDING the password —
# rotate PROSSIMA_APP_PASSWORD after the init run if any migration errored.

# 5. Tear the bastion down (it is not managed by Terraform):
aws ec2 terminate-instances --instance-ids "$BASTION_ID"
```

> The `prossima_app` role password (`PROSSIMA_APP_PASSWORD` above) is set
> out-of-band here; wire it into Secrets Manager as part of Phase D7. The
> **master** password is already RDS-managed (`rds_master_password_secret_arn`).

Then:

1. **Swap `.env`** — point the 5 `*_DATABASE_URI` at `rds_primary_endpoint` and
   the 4 `*_READ_REPLICA_URI` at `rds_replica_endpoints[0]` (same DB names; only
   the host changes). Keep `DB_SSL` / `CORE_DB_TLS` at their default (`require`);
   do **not** set `=disable` for RDS.
2. **Replica URIs** — the 4 `*_READ_REPLICA_URI` are set in `.env` by the
   operator for now. Wiring them through Secrets Manager / ECS config is tracked
   as a follow-up; **issue #7 stays open** until the deployed values and replica
   connectivity are verified end-to-end.

### Teardown (break-glass — greenfield pre-traffic only)

The primary is fail-closed by default (issue #7: the prod instance must never be
destroyed once it holds real data): `db_deletion_protection = true`,
`skip_final_snapshot = false`, and `lifecycle.prevent_destroy = true`. To destroy
for a clean greenfield re-create:

1. Edit `rds.tf` and flip `lifecycle.prevent_destroy` to `false` (the explicit
   break-glass code change — Terraform forbids a variable here).
2. In tfvars set `db_deletion_protection = false` and `db_skip_final_snapshot = true`.
3. `terraform apply` (to pick up the lifecycle + var changes), then `terraform destroy`.
4. Revert the `prevent_destroy` edit before re-applying.

The read replica needs no break-glass: it hardcodes `skip_final_snapshot = true`
and is removed by setting `db_create_read_replica = false`.

### Cost (ap-southeast-2, ballpark)

`db.t4g.small` Multi-AZ primary + single-AZ replica ≈ **3× one instance**
(~$55–65/mo). Set `db_create_read_replica = false` for a cheaper first apply
(the replica env vars then alias the primary until it is toggled back on).

## Phase C2 — ElastiCache Redis (two Multi-AZ replication groups)

`elasticache.tf` provisions two Redis replication groups in the foundation
VPC's private subnets, one per app URI:

- **`prossima-prod-redis`** — backs `REDIS_URI` (sessions / rate limits /
  queue coordination): `cache.t4g.small` ×2, Multi-AZ + automatic failover,
  **1-day snapshots** (coordination state worth a rollback window).
- **`prossima-prod-redis-cache`** — backs `REDIS_CACHE_URI` (rebuildable
  cache): `cache.t4g.micro` ×2, Multi-AZ, no snapshots.

Both: engine **7.1** (region max — `describe-cache-engine-versions`, checked
2026-08-15; validated to the `default.redis7` parameter-group family), **TLS
in transit required**, CMK at rest, **AUTH token set at creation**, and
`lifecycle.prevent_destroy = true` (ElastiCache has no
`deletion_protection`/final-snapshot lever, so this is the only fail-closed
control).

### Pre-apply (operator)

Export the AUTH token — the variable is **required and sensitive**; without
it `plan`/`apply` refuse to run (deliberate fail-closed; terraform.tfvars is
committed, so the token never goes there):

```bash
# hex, NOT base64: `openssl rand -base64 32` can emit `/` (and `+`), which
# ElastiCache auth tokens reject — the variable description says the same.
export TF_VAR_redis_auth_token="$(openssl rand -hex 24)"        # 48 hex chars; keep it — D2 needs the same value
./tf.sh plan    # expect: 4 to add (subnet group + SG + 2 replication groups), 0 to change/destroy
```

### After `terraform apply` (~10–15 min)

Connectivity check from a host inside the VPC (a C1-style SSM bastion in a
public subnet works — the groups are private-subnet only). Note `--tls` is
mandatory and the token is required — the plain `redis-cli -h … ping` from
issue #8's original text fails by design:

```bash
redis-cli --tls -a "$TF_VAR_redis_auth_token" -h <redis_main_endpoint-host> ping   # PONG
```

Then D2 wires `REDIS_URI` / `REDIS_CACHE_URI` to
`rediss://default:<token>@<host>:6379`. **D2 dependency:** node-redis
defaults to `rejectUnauthorized=true` and ElastiCache certs chain to the
Amazon ElastiCache CA (not in Node's trust store) — the CA-trust config
change is tracked in issue #57 and must land before the URIs flip.

### Teardown (break-glass)

1. Edit `elasticache.tf` and flip both `lifecycle.prevent_destroy` blocks to
   `false` (the explicit break-glass code change — Terraform forbids a
   variable here; mirrors `rds.tf`).
2. `./tf.sh destroy` — ElastiCache takes **no final snapshot** on delete;
   the main group's last nightly snapshot (retention 1) is all you get.
3. Revert the `prevent_destroy` edits before re-applying.

### Cost (ap-southeast-2, ballpark)

~2× $16 (main, `cache.t4g.small`) + 2× $8 (cache, `cache.t4g.micro`) ≈
**$48/mo**.

## Phase C6 — the 9 application S3 buckets

`s3.tf` provisions the app's object storage via one `for_each` map
(`locals.app_buckets`), so every bucket gets the identical posture:
**versioning Enabled** (hard requirement — `S3StorageBackend.getSortedFileVersions`
uses `ListObjectVersions`; the Phase A live contract proved the shape),
**SSE-KMS with the foundation CMK + bucket keys**, **public-access-block
all-on**, and a **TLS-only deny policy** (`aws:SecureTransport=false → Deny`).
`uploads` keeps PAB on — public delivery is C7's CloudFront+OAC path; nothing
is served directly from the bucket.

### Public delivery — CloudFront + OAC (C7 #50, `cloudfront.tf`)

Avatars (the only `publicUrl()` consumer) are served from
**`assets.prossimatech.com`**: a CloudFront distribution whose Origin Access
Control signs S3 requests (SigV4, scoped to the distribution via
`aws:SourceArn` — not a public policy, which is why PAB stays all-on). The
runtime side is `S3_PUBLIC_BASE_URL` on the front family
(`ecs_app.tf`); the **signed-URL fallback** for an unset/misconfigured base
URL is the code half (PR #81) — avatars degrade to signed URLs, never 500.

The cert lives in **us-east-1** (CloudFront serves custom domains only from
us-east-1 certs; the D1/D2 certs in ap-southeast-2 cannot — hence the
aliased provider in `versions.tf`).

**Two operator Hostinger rows close the loop** (parent-zone name — the #112
rule: `app.*` names are unservable by Hostinger). Hostinger's Name field is
**ZONE-RELATIVE** — enter the TRUNCATED form, not the FQDN (the trap this
repo hit twice: D1's validation-CNAME confusion, D2's `connectors` vs
`connectors.app`):

1. **ACM validation** — chicken-and-egg resolved by applying the CERT
   alone first (the record only exists in state once the cert does —
   `terraform output` cannot print it before that; same flow as the #112
   connectors cert):
   ```bash
   ./tf.sh plan -out=c7-cert.tfplan -target=aws_acm_certificate.assets
   chmod 600 c7-cert.tfplan && ./tf.sh apply c7-cert.tfplan && rm c7-cert.tfplan
   ./tf.sh output assets_acm_validation_record   # NOW it prints
   ```
   At Hostinger: Name = the FQDN truncated at the zone (e.g.
   `_x8f3....assets`), Type CNAME, Points to = the output's `value`.
   ACM renews off it forever. THEN run stage-1 below (its validation
   resource now completes instead of timing out at 10m).
2. **The alias** — add AFTER stage-1 and BEFORE stage-2 (see the cutover
   window below): Name `assets` (zone-relative), CNAME → `./tf.sh output
   -raw assets_cloudfront_domain`.

**Apply order** (this PR touches front task defs via the env): the D4
two-stage flow — see the D4 section for the gate contract. Exact targets:

```bash
# Stage 1 — register the front-migrate revision (the env change) + the C7
# resources. NOTE the last target: the bucket policy is a for_each resource;
# the C7 grant is an in-place update to the "uploads" INSTANCE.
./tf.sh plan -out=c7-stage1.tfplan \
  -target=aws_ecs_task_definition.front_migrate \
  -target=aws_acm_certificate.assets \
  -target=aws_acm_certificate_validation.assets \
  -target=aws_cloudfront_origin_access_control.assets \
  -target=aws_cloudfront_distribution.assets \
  -target='aws_s3_bucket_policy.app["uploads"]'
./tf.sh apply c7-stage1.tfplan && rm c7-stage1.tfplan

# Stage 2 — roll the front task defs + services (the env lands on the
# running services here, not before). Add Hostinger row 2 in the gap
# between the stages.
./tf.sh plan -out=c7-stage2.tfplan \
  -target=aws_ecs_task_definition.front_api \
  -target=aws_ecs_task_definition.front_workers \
  -target=aws_ecs_service.front_api \
  -target=aws_ecs_service.front_workers
./tf.sh apply c7-stage2.tfplan && rm c7-stage2.tfplan
```

Between the stages run the D4 gate verbatim: `./scripts/deploy_gate.sh
pre-deploy` after stage-1, and after stage-2 `./scripts/deploy_gate.sh wait
front-api front-workers` then `./scripts/deploy_gate.sh post-deploy`. The
targeted plans also keep the #128 pre-existing drift (qdrant/temporal) out
of every apply.

**Cutover window (why row 2 slots between the stages):** the #81 fallback
covers `S3_PUBLIC_BASE_URL` UNSET only — a *set-but-not-yet-serving* value
is undetectable at serialization and emits broken avatar URLs (recorded on
#50). Stage-2 is what sets the env on the running services, so
`assets.prossimatech.com` must resolve AND serve before stage-2 rolls. The
stage-1 → gate gap is the natural slot: the distribution exists (the
output answers) while the services still run the old env. DNS propagation
adds minutes — add the row as soon as stage-1 completes, verify with the
`curl` below, then proceed.

**DoD** (issue #50):

```bash
# public-access-block still all-on (exact bucket from the output map):
aws s3api get-public-access-block \
  --bucket "$(./tf.sh output -json app_bucket_names | jq -r .uploads)"   # expect all true
# avatar fetchable through CloudFront (upload one via the app, then):
curl -fsSI "https://assets.prossimatech.com/files/w/<ws>/<file>/public"
# fallback (unset S3_PUBLIC_BASE_URL): pinned by PR #81's endpoint tests —
# 200 + signed URL minted for exactly files/w/<ws>/<file>/public. No live
# probe in this rollout: the apply SETS the var; the fallback exists for
# the unset/misconfigured case, which the tests cover.
```

| Purpose | Env var | Front access |
|---|---|---|
| uploads | `UDAY_UPLOAD_BUCKET` | CRUD |
| private-uploads | `UDAY_PRIVATE_UPLOADS_BUCKET` | CRUD |
| upsert-queue | `UDAY_UPSERT_QUEUE_BUCKET` | CRUD |
| data-sources | `UDAY_DATA_SOURCES_BUCKET` | CRUD |
| webhook-requests | `UDAY_WEBHOOK_REQUESTS_BUCKET` | CRUD |
| llm-traces | `UDAY_LLM_TRACES_BUCKET` | CRUD |
| poke-user-config | `UDAY_POKE_USER_CONFIG_BUCKET` | CRUD |
| tables | `UDAY_TABLES_BUCKET` | CRUD |
| egress-policy | `EGRESS_PROXY_POLICY_BUCKET` | **read-only** (front only reads it — `getEgressPolicyBucket`; egress-proxy/E6 owns writes) |

Version growth is bounded (#64): **noncurrent versions expire after 30 days**
(`app_s3_noncurrent_version_retention_days`) and incomplete multipart uploads
abort after 7 days (`app_s3_multipart_abort_days`). Current objects are never
expired by Terraform — the apps manage their own object lifetimes. The
`front_task_s3` IAM policy grants the future front task role (attached in D2)
CRUD on the 8 app buckets + read-only on egress-policy + the KMS actions
SSE-KMS requires.

### Pre-apply (operator)

None beyond the standard — both lifecycle knobs are defaulted and validated
(≥1 day). `./tf.sh plan` should show only additions.

### After `terraform apply` — DoD verification (issue #12)

```bash
for b in $(terraform output -json app_bucket_names | jq -r '.[]'); do
  aws s3api get-bucket-versioning --bucket "$b" | grep Enabled     # all 9
  aws s3api get-bucket-encryption --bucket "$b" | grep aws:kms     # all 9
  aws s3api get-public-access-block --bucket "$b" | grep true      # 4x true
done
```

Then set the 8 `UDAY_*_BUCKET` env vars from `app_bucket_names` (paired with
`app_bucket_env_vars` for the names), flip `STORAGE_BACKEND=s3`, and run the
multi-bucket smoke (`UDAY_TEST_STORAGE_BUCKETS=...`, the #49 matrix) — the
issue #12 DoD.

### Teardown (break-glass)

1. Edit `s3.tf` and flip the `aws_s3_bucket.app` `lifecycle.prevent_destroy`
   block to `false` (the explicit break-glass code change — Terraform forbids
   a variable here; mirrors `rds.tf`/`elasticache.tf`).
2. `./tf.sh destroy` — S3 delete is destructive and versioned objects go with
   the bucket; there is no final-snapshot equivalent.
3. Revert the `prevent_destroy` edit before re-applying.

### Cost (ap-southeast-2, ballpark)

Storage is usage-based (~$0.025/GB standard) — effectively **$0 + requests
for v1** (bucket keys keep the KMS per-request cost negligible); lifecycle
rules prevent the silent unbounded-version growth that would otherwise
dominate.

## Phase C3 — OpenSearch Service domain

`opensearch.tf` provisions the app's search/analytics cluster as a VPC-only
OpenSearch Service domain: **engine OpenSearch_2.19** (newest 2.x in-region,
`list-versions` checked live 2026-08-16), **t3.small.search ×2 across 2 AZs**
(zone-aware; the workload/capacity/availability decision — including the
accepted AWS "avoid t3.small in production" trade-off and the upgrade
triggers — is recorded on
[issue #9](https://github.com/prossima-ai/Beta-App-ProssimaAI/issues/9),
2026-08-16),
20 GB gp3/node, **foundation CMK at rest**, node-to-node TLS, HTTPS enforced
(TLS 1.2 minimum), private subnets, SG 443 from `vpc_cidr` (D2 tightens to
the ECS task SG).

**Availability — read this as an outage-on-AZ-loss design, not N−1.** With 2
data nodes and no dedicated masters, the cluster needs a majority of
master-eligible nodes to serve: **an AZ loss takes the domain DOWN until AWS
replaces the node** (typically minutes, up to tens of minutes) — AWS's
documented behavior for this topology. This is an explicitly accepted
beta-scale trade-off (issue #9 sizing amendment, 2026-08-17), with recorded
upgrade triggers (3× dedicated masters, or 3 data nodes across 3 AZs).
Zone awareness protects against single-NODE failures only.

**Auth**: fine-grained access control with the **internal user database** and
a master user — the app's `ELASTICSEARCH_USERNAME`/`ELASTICSEARCH_PASSWORD`
basic auth (the client swap is PR #67; the query DSL in use is
7.x-compatible, and `analysis-icu` ships bundled in the OpenSearch
distribution). The domain access policy is the AWS basic-auth pattern
(allow `es:ESHttp*` broadly — FGAC still rejects every request without valid
credentials, and the SG keeps the endpoint VPC-internal).

### Pre-apply (operator)

```bash
# once, ever — base64, NOT hex: OpenSearch's master-user policy needs
# upper+lower+digit+special, 8-128 chars (plain hex fails it, unlike the
# redis/qdrant tokens; AWS caps MasterUserPassword at 128).
# REJECTION LOOP (required): base64's only special characters are + and / —
# a single `openssl rand -base64 24` draw has NONE of them ~36% of the time
# and would fail the Terraform validation. Regenerate until all four
# classes are present (typically 1-2 draws).
PW=$(openssl rand -base64 24)
until printf '%s' "$PW" | grep -q '[[:lower:]]' \
   && printf '%s' "$PW" | grep -q '[[:upper:]]' \
   && printf '%s' "$PW" | grep -q '[[:digit:]]' \
   && printf '%s' "$PW" | grep -q '[^[:alnum:]]'; do
  PW=$(openssl rand -base64 24)
done
# Extract the pinned master username PORTABLY (sed, not grep -P — GNU-only)
# and FAIL LOUDLY if tfvars lost the pin (a silent fallback would re-introduce
# the hard-code this replaced).
OS_USER_GENERATED="$(sed -n 's/^opensearch_master_username[[:space:]]*=[[:space:]]*"\([^"]*\)".*/\1/p' terraform.tfvars)"
[ -n "$OS_USER_GENERATED" ] || { echo "FATAL: pin opensearch_master_username in terraform.tfvars first"; exit 1; }
umask 177 && printf 'TF_VAR_opensearch_master_password=%s\nELASTICSEARCH_USERNAME=%s\nELASTICSEARCH_PASSWORD=%s\n' \
  "$PW" "$OS_USER_GENERATED" "$PW" \
  > .env.aws-prod-opensearch.local

# every plan/apply session:
set -a; source .env.aws-prod-opensearch.local; set +a
export TF_VAR_redis_auth_token="$(grep -oE '[0-9a-f]{48}' .env.aws-prod-redis.local)"
./tf.sh plan    # expect additions only (SG + domain), 0 destroy — ~15-45 min apply
```

⚠ **Disclosure** (same class as the C2 redis token; the C4 qdrant key follows the same
pattern): the
master password is TF-injected, so it **lands in Terraform state**.

### After `terraform apply` — DoD verification (issue #9)

The domain endpoint is VPC-private — reach it from the laptop in three steps:

1. **Bastion**: launch the C1 SSM bastion (Phase C1 "Operator steps", steps
   0-1 — the `prossima-ssm-bastion` instance profile is retained for reuse;
   they yield `$BASTION_ID`). Post-C4, any SSM-managed in-VPC host (e.g. a
   Qdrant node) works identically — the command below is host-agnostic.
2. **Tunnel**: port-forward a local port to the domain's 443 through SSM.
3. **Routing**: map the domain hostname to the local port so TLS SNI and
   certificate validation see the REAL hostname (the connection goes to the
   tunnel, not to the unroutable VPC address). curl could do this per-call
   with `--resolve`, but the tsx index script has no equivalent — a hosts
   entry works for BOTH.

```bash
# (1) Derive the connection values from Terraform outputs — the authoritative
#     source (the master username is tfvars-overridable; never hard-code it).
#     Run from infra/aws/ in the same shell you applied from (output reads the
#     remote state, so it needs the same AWS creds).
cd infra/aws
OS_USER="$(terraform output -raw opensearch_master_username)"
ENDPOINT_HOST="$(terraform output -raw opensearch_endpoint)"
ENDPOINT_HOST="${ENDPOINT_HOST#https://}"   # strip the scheme — the tunnel,
                                            # hosts entry, and SNI want the bare host
cd ../..

# (2) Port-forward local 9443 -> domain 443. Run in its own shell; stays open.
#     9443 to avoid clashing with the C1 (15432) / C2 (16379/16380) tunnels.
aws ssm start-session --target "$BASTION_ID" \
  --document-name AWS-StartPortForwardingSessionToRemoteHost \
  --parameters "{\"host\":[\"$ENDPOINT_HOST\"],\"portNumber\":[\"443\"],\"localPortNumber\":[\"9443\"]}"

# (3) Route the domain hostname to the tunnel (sudo; removed again in the
#     cleanup step at the end).
echo "127.0.0.1 $ENDPOINT_HOST" | sudo tee -a /etc/hosts
```

With basic auth, through the tunnel (note the `:9443` port everywhere):

```bash
curl -su "$OS_USER":"$ELASTICSEARCH_PASSWORD" \
  "https://$ENDPOINT_HOST:9443/_cat/plugins" | grep analysis-icu   # bundled — DoD
curl -su "$OS_USER":"$ELASTICSEARCH_PASSWORD" \
  "https://$ENDPOINT_HOST:9443/_cluster/health"                    # green
# no/incorrect password -> 401 (auth verified); then re-plan -> "No changes"
```

> **⚠ PREREQUISITE for the block below — client swap (PR #67) merged AND
> verified.** `create_elasticsearch_index.ts` runs `getClient()`, which on
> current `main` still resolves to `@elastic/elasticsearch` — and that client
> REJECTS an OpenSearch domain (product-header verification). Until #67 is
> merged and the tsx script is verified to connect through
> `@opensearch-project/opensearch`, these index creations cannot succeed.
> The curl blocks above are client-independent and safe to run now; the
> service-level write/search/delete proof at the end is likewise curl-only.

Then create the 3 live indices (the `*.settings.ap-southeast-2.json` files
are in-tree from #51):

```bash
# NOTE: run from front/ — tsx resolves the @app alias from front/tsconfig.json
# (verified live 2026-08-16: the root-cwd form fails with Cannot find module).
# REGION is REQUIRED outside development: create_elasticsearch_index.ts reads
# it via EnvironmentConfig.getEnvVariable("REGION") when NODE_ENV != development.
# The env prefix is PER-COMMAND (not exported) — each of the three invocations
# below carries it in full. The :9443 port is tunnel-only: D2's real value is
# the opensearch_endpoint output (443, no port suffix).
# --execute is REQUIRED: makeScript prints "Script was not executed" without
# it — yet the script's worker runs REGARDLESS (it never reads the flag), so
# omitting --execute would CREATE the index AND print a warning that invites
# a doomed retry into "index already exists" (helper-level fix tracked in a
# follow-up issue).
cd front
REGION=ap-southeast-2 \
ELASTICSEARCH_URL="https://$ENDPOINT_HOST:9443" \
ELASTICSEARCH_USERNAME="$OS_USER" ELASTICSEARCH_PASSWORD="$ELASTICSEARCH_PASSWORD" \
  npx tsx scripts/create_elasticsearch_index.ts --execute \
    --index-name agent_message_analytics --index-version 2
REGION=ap-southeast-2 \
ELASTICSEARCH_URL="https://$ENDPOINT_HOST:9443" \
ELASTICSEARCH_USERNAME="$OS_USER" ELASTICSEARCH_PASSWORD="$ELASTICSEARCH_PASSWORD" \
  npx tsx scripts/create_elasticsearch_index.ts --execute \
    --index-name user_search --index-version 1
REGION=ap-southeast-2 \
ELASTICSEARCH_URL="https://$ENDPOINT_HOST:9443" \
ELASTICSEARCH_USERNAME="$OS_USER" ELASTICSEARCH_PASSWORD="$ELASTICSEARCH_PASSWORD" \
  npx tsx scripts/create_elasticsearch_index.ts --execute \
    --index-name agent_document_outputs --index-version 1

# DoD "indexing + search work": a WRITE->READ round-trip with an exact-hit
# assertion on a throwaway index (never the live ones), then delete it.
# Every step fails loudly — no silent-zero-hit pass.
SMOKE_ID="c3-smoke-$(date +%s)"
curl -sS -u "$OS_USER":"$ELASTICSEARCH_PASSWORD" -X PUT \
  "https://$ENDPOINT_HOST:9443/$SMOKE_ID" \
  -H 'Content-Type: application/json' \
  -d '{"mappings":{"properties":{"marker":{"type":"keyword"}}}}' \
  | grep -q '"acknowledged":true' || { echo "SMOKE FAIL: index create"; exit 1; }
curl -sS -u "$OS_USER":"$ELASTICSEARCH_PASSWORD" -X POST \
  "https://$ENDPOINT_HOST:9443/$SMOKE_ID/_doc?refresh=wait_for" \
  -H 'Content-Type: application/json' \
  -d '{"marker":"c3-smoke-proof"}' \
  | grep -q '"result":"created"' || { echo "SMOKE FAIL: doc write"; exit 1; }
curl -sS -u "$OS_USER":"$ELASTICSEARCH_PASSWORD" \
  "https://$ENDPOINT_HOST:9443/$SMOKE_ID/_search" \
  -H 'Content-Type: application/json' \
  -d '{"query":{"term":{"marker":"c3-smoke-proof"}}}' \
  | grep -q '"total":{"value":1,"relation":"eq"' \
  || { echo "SMOKE FAIL: exact-hit search"; exit 1; }
echo "SMOKE PASS: write + exact-hit search verified on $SMOKE_ID"
curl -sS -u "$OS_USER":"$ELASTICSEARCH_PASSWORD" -X DELETE \
  "https://$ENDPOINT_HOST:9443/$SMOKE_ID" \
  | grep -q '"acknowledged":true' || { echo "SMOKE FAIL: cleanup"; exit 1; }

# Cleanup: drop the hosts entry (and terminate the bastion if you launched one).
# sed -i.bak (NOT bare -i): portable across GNU and BSD/macOS sed — BSD sed
# requires a suffix argument, and a failed cleanup would leave the domain
# hostname pinned to 127.0.0.1 after the tunnel closes.
sudo sed -i.bak "\|^127.0.0.1 $ENDPOINT_HOST\$|d" /etc/hosts && sudo rm -f /etc/hosts.bak
```

D2 wires `ELASTICSEARCH_URL` from the `opensearch_endpoint` output and
`ELASTICSEARCH_USERNAME` from `opensearch_master_username`; the password
never transits Terraform outputs (operator-held `.env.aws-prod-opensearch.local`
→ D2 task secret; D7: Secrets Manager, exposed as its own ARN output then).

### Password rotation (v1) + the D7 path

The master-user password updates **in place** (`terraform apply` with a new
`TF_VAR_opensearch_master_password`) — but the app keeps serving with the OLD
password until its env flips, and FGAC allows one password per user, so
rotate in a quiet window: update `.env`/task env first is NOT possible
(single password) — instead: apply the new password, immediately update the
task-def secret + `.env.aws-prod-opensearch.local`, redeploy. D7 moves the
password to Secrets Manager with the same in-place semantics.

### Teardown (break-glass)

1. Edit `opensearch.tf` and flip the `aws_opensearch_domain.app`
   `lifecycle.prevent_destroy` block to `false` (the explicit break-glass
   code change — Terraform forbids a variable here; mirrors the other Phase C
   files).
2. `./tf.sh destroy` — the indices go with the domain; analytics history is
   not reproducible from the DBs alone.
3. Revert the `prevent_destroy` edit before re-applying.

### Cost (ap-southeast-2, ballpark)

2 × `t3.small.search` ≈ **$53/mo** + 2 × 20 GB gp3 ≈ **$4/mo** + negligible
CMK/data-transfer ≈ **~$57/mo**.

## Phase C4 — Qdrant on EC2 (primary + secondary, authenticated)

`qdrant.tf` replicates the `docker-compose.yml` Qdrant topology onto two
dedicated EC2 nodes in the B1 private subnets (one per AZ):

- **`qdrant/qdrant:v1.18.3`** (exact-tag pinned, tfvars; linux/arm64 verified)
  run via Docker from a systemd unit — secondary joins the primary with
  `--bootstrap`, both advertise their gossip address on **6335**; REST
  **6333** / gRPC **6334**. Host networking on a one-container node: the
  advertised URI is the host IP with no docker-bridge DNAT in the Raft path;
  the **SG** gates every port (client rules 6333/6334 from `vpc_cidr` until
  D2 replaces them with the ECS task SG as source; inter-node peer rules
  6333/6334/6335 are SG-self-referenced and stay through D2).
- **TLS everywhere, from boot** (epic #1 GO/NO-GO gate): service TLS on REST
  + gRPC, peer TLS + verified identity on 6335, and internal (p2p) api-key
  verification. One internal CA (Terraform `hashicorp/tls`, 10y) signs a
  per-node server cert (2y, SAN = the pinned IP). The API key and the
  vectors never cross plaintext. Cert/key material is delivered via
  `user_data` → `/etc/qdrant/tls/` (0600 key) → read-only container mount.
  See "TLS on the wire" below for the client-trust story.
- **PINNED private IPs** (`cidrhost ... .100` of private subnets 0/1 — see
  the `qdrant_private_ips` output): a Raft cluster stores peer URIs, so IPs
  must survive instance replacement — which they do, by construction. Any
  `user_data` change (key/cert rotation, image bump) replaces the nodes via
  the **staged rollout** runbook: the data volumes are separate
  `aws_ebs_volume` resources that re-attach, and the cluster re-forms from
  disk at the same addresses.
- **Storage**: gp3 (50 GB default) per node for `/qdrant/storage`, XFS,
  mounted by LABEL, encrypted to the foundation CMK, `prevent_destroy`.
- **Backups**: `aws_backup_plan` — daily 16:00 UTC snapshots of both data
  volumes into a dedicated CMK-encrypted vault, 30-day retention. Restores
  are the F4 Qdrant-failover path.
- **Node access**: `AmazonSSMManagedInstanceCore`-only instance role (no SSH
  keys/ports; `aws ssm start-session` — needs the NAT, which this PR turns
  on: the private subnets must reach docker.io + AL2023 dnf + SSM, and
  Phase D connectors need SaaS HTTPS egress regardless).
- **Auth is mandatory, not optional**: core reads `QDRANT_CLUSTER_0_URL`
  **and** `QDRANT_CLUSTER_0_API_KEY` (`core/src/data_sources/qdrant.rs:82-101`)
  and **refuses to boot** without the key (`core/bin/core_api.rs:92`).

### TLS on the wire (service + peer + internal auth)

Qdrant runs with `QDRANT__SERVICE__ENABLE_TLS=true`,
`QDRANT__CLUSTER__P2P__ENABLE_TLS=true`, and
`QDRANT__SERVICE__ENFORCE_INTERNAL_AUTH=true` from first boot — the epic #1
"TLS everywhere" gate, not a deferral. Consequences and client story:

- **Endpoints are `https://`**: the `qdrant_grpc_url` / `qdrant_rest_endpoints`
  outputs carry the scheme; a plaintext `http://` request fails (the smoke
  asserts this).
- **Internal CA** (`hashicorp/tls` provider): ECDSA P-256, 10y CA, per-node
  2y server certs with the pinned IP in the SAN. The **`qdrant_ca_cert`
  output is the client-side PEM** (public material — a CA cert is handed to
  every client, not a secret).
- **core (Rust) client trust — D2 step, stated honestly**: qdrant-client
  1.18 builds a TLS channel from an `https://` URL but verifies against the
  **OS certificate store only** (no CA-pinning API in 1.18 or 1.19 — checked
  in the vendored crate source). D2 therefore bakes `qdrant_ca_cert` into
  the core task image (COPY + update-ca-trust, or an equivalent OS-store
  mount). Until D2, nothing points core at the cluster (the wiring is
  D2-gated anyway); after D2 the trust is image-deep and cannot drift.
- **Local smokes / operators**: install the CA into the host trust store
  (`sudo cp ca.pem /usr/local/share/ca-certificates/prossima-qdrant-ca.crt
  && sudo update-ca-certificates`) so curl and the Rust smoke bin verify
  natively — see the DoD smoke below.
- **Disclosure**: the CA + node private keys are Terraform-generated and land
  in `user_data`/tfstate — the SAME class as the API key (header of
  `qdrant.tf`), same mitigations (private+encrypted state; D7 moves the key;
  cert re-issue is a staged rollout).
- **Rotation**: LEAF-cert changes (same CA) flow through `user_data` → the
  "Staged rollout" runbook (one node at a time; peers verify the new leaf
  against the unchanged `ca.pem`). API-KEY and CA rotations are
  full-cluster restarts — see "API-key + CA rotation" above (no dual-key /
  dual-trust window exists in v1.18.3). `tls.cert_ttl` hot-reload covers the
  REST side only — gRPC and peer channels need the restart the runbooks
  already perform.

### Collections — live-inventory verdict + disposition (2026-08-16)

The migration decision is based on a **live inventory of the authoritative
source** (the docker-compose Qdrant pair this cluster replaces), not on DB
state: on 2026-08-16 the two source containers were started (volumes intact),
queried, and stopped again. Findings (raw outputs preserved in the PR/issue
#10 evidence):

- **Exactly ONE collection exists**: `c_openai_text-embedding-3-large-1536`
  — the shell `qdrant_create_collection` made during the 2026-08-01
  SETUP_VERIFICATION run (config matches the bin's output exactly: 1536d
  Cosine, custom sharding × 24 keys, replication_factor 2, scalar int8
  `always_ram`).
- **It holds ZERO vectors**: `POST /points/count {"exact":true}` → `0`;
  all 48 shards report `points_count: 0`; `indexed_vectors_count: 0`;
  empty update queue. It has never held data.

**Disposition (owner-approved, the C1 RDS "start clean" precedent): nothing
to migrate.** The EC2 cluster starts empty and the operator creates the
collection shells ONCE per cluster via the same manually-run CLI bin (no
automatic bootstrap exists anywhere in `core/` — `create_collection` is the
only call site, with an interactive confirm). The bin is checked against an
existing collection: it refuses rather than duplicates, so a re-run cannot
create a second copy. Issue #10 stays open until the shells exist on the EC2
cluster and serve a round-trip:

```bash
cd core && cargo run --bin qdrant_create_collection -- \
  --provider openai --model text-embedding-3-large-1536 --cluster cluster-0
cd core && cargo run --bin qdrant_create_collection -- \
  --provider mistral --model mistral-embed --cluster cluster-0
```

(`replication_factor=2` + custom sharding with 24 shard keys come from the
bin itself; both nodes are peers — the "secondary" is a Qdrant-native
replica, not an app read-replica.)

### Pre-apply (operator)

Export the API key — the variable is **required and sensitive**; without it
`plan`/`apply` refuse to run (fail-closed, same as the C2 redis token):

```bash
# once, ever: generate + persist to the gitignored 0600 file at the repo root
KEY=$(openssl rand -hex 24)
umask 177 && printf 'TF_VAR_qdrant_api_key=%s\nQDRANT_CLUSTER_0_API_KEY=%s\n' "$KEY" "$KEY" \
  > .env.aws-prod-qdrant.local

# every plan/apply session:
set -a; source .env.aws-prod-qdrant.local; set +a
export TF_VAR_redis_auth_token="$(grep -oE '[0-9a-f]{48}' .env.aws-prod-redis.local)"
./tf.sh plan   # expect additions only (C4 resources + the NAT flip), 0 destroy
```

⚠ **Disclosure (same class as the C2 redis token):** the key is injected via
`user_data`, so it **lands in Terraform state**. Treat state read access as
key read access.

### After `terraform apply` — DoD verification (issue #10)

Both nodes boot in ~5-10 min (image pull through the NAT, then the cluster
forms). The DoD is proven by **`scripts/qdrant-smoke.sh`** — an executable
check that exits non-zero on any failure. Per node it verifies:

1. `GET /readyz` (no auth — plain-text liveness ONLY; in v1.18.x this route
   **bypasses** api-key auth, so it proves shard readiness and nothing else),
2. the auth matrix on the **protected** `GET /cluster` route: no key → 401,
   wrong key → 401, correct key → 200,
3. `/cluster` structure: exactly **2 peers** (both pinned gossip URIs when
   `QDRANT_EXPECTED_PEER_IPS` is set), raft role in
   {Leader, Follower, Candidate}, term > 0, `pending_operations == 0`,
4. **TLS proof**: a plaintext `http://` request must NOT succeed while the
   `https://` endpoint does,
5. a **real authenticated gRPC round-trip** — `cargo run --bin
   qdrant_list_collections` through the same `QdrantClients` core-api uses
   (a NEW read-only bin; unlike `QdrantClients::build()`'s warn-only health
   check, it hard-fails).

Run it (from the operator host, through SSM port-forwards — the C1 bastion
pattern; host egress is flaky, expect ETIMEDOUT retries and read the actual
error text before theorizing):

```bash
# 1) CA: export it once and install into the OS trust store (the Rust client
#    verifies https:// against the system store — see "TLS on the wire";
#    node certs carry BOTH the pinned IP and 127.0.0.1 in their SANs, so
#    tunnel URLs verify cleanly):
cd infra/aws && terraform output -raw qdrant_ca_cert > /tmp/qdrant-ca.pem
sudo cp /tmp/qdrant-ca.pem /usr/local/share/ca-certificates/prossima-qdrant-ca.crt
sudo update-ca-certificates

# 2) three tunnels (each in its own terminal / tmux pane):
#    primary REST 6333->16333, secondary REST 6333->16336, primary gRPC 6334->16344
aws ssm start-session --target "$PRIMARY_ID" --document-name AWS-StartPortForwardingSessionToRemoteHost \
  --parameters '{"host":["10.42.32.100"],"portNumber":["6333"],"localPortNumber":["16333"]}'
aws ssm start-session --target "$SECONDARY_ID" --document-name AWS-StartPortForwardingSessionToRemoteHost \
  --parameters '{"host":["10.42.96.100"],"portNumber":["6333"],"localPortNumber":["16336"]}'
aws ssm start-session --target "$PRIMARY_ID" --document-name AWS-StartPortForwardingSessionToRemoteHost \
  --parameters '{"host":["10.42.32.100"],"portNumber":["6334"],"localPortNumber":["16344"]}'

# 3) the smoke (expects: PASS, exit 0):
set -a; source .env.aws-prod-qdrant.local; set +a
QDRANT_PRIMARY_REST=https://127.0.0.1:16333 \
QDRANT_SECONDARY_REST=https://127.0.0.1:16336 \
QDRANT_GRPC_URL=https://127.0.0.1:16344 \
QDRANT_CA_CERT=/tmp/qdrant-ca.pem \
QDRANT_EXPECTED_PEER_IPS=10.42.32.100,10.42.96.100 \
infra/aws/scripts/qdrant-smoke.sh
```

(The pinned IPs in the tunnels are the `qdrant_private_ips` output values;
the tunneled URLs use 127.0.0.1 — in the node certs' SANs — so both curl
`--cacert` and the Rust system-store verification pass through the forward.)

Post-smoke DoD items: **fail-closed bootstrap proof** (SSM: stop the qdrant
unit, `umount /qdrant/storage`, `systemctl start qdrant` → it must refuse to
start until the mount returns), **staged-rollout marker proof** (write a
marker to `/qdrant/storage/`, roll one node, verify the marker survived),
then `./tf.sh plan` → **"No changes"**.

Then D2 wires `QDRANT_CLUSTER_0_URL` from the `qdrant_grpc_url` output +
`QDRANT_CLUSTER_0_API_KEY` as a task secret (D7 → Secrets Manager).

### API-key + CA rotation — FULL-CLUSTER restart (no dual-key window)

Qdrant v1.18.3 has **no alt/secondary API key** (`config.yaml` exposes only
`api_key` / `read_only_api_key` / `jwt_rbac` / `enforce_internal_auth`), and
peers forward the REGULAR api key on internal requests. With
`ENFORCE_INTERNAL_AUTH=true`, a mixed-key cluster (one node new, one old)
rejects each other's internal traffic — so a key (or CA) change is **not**
a one-node-at-a-time operation. The rotation sequence:

1. **Prepare** the new key (`openssl rand -hex 24`) — for a CA change,
   re-issue the whole chain (the `tls_*` resources regenerate; see below).
2. **Both nodes, seconds apart** (either via SSM: edit
   `/etc/qdrant/qdrant.env` + `systemctl restart qdrant` on each; or via
   Terraform: change the inputs, flip `qdrant_deletion_protection=false`,
   apply) — expect Raft **writes to stall for the seconds between the two
   restarts** (a 2-node cluster's quorum is both nodes); reads continue.
   The cluster re-forms as soon as both nodes run the new material.
3. **Verify with the C4 smoke** (both nodes, auth matrix + `/cluster`
   `pending_operations == 0`), update `.env.aws-prod-qdrant.local`, and
   restore `qdrant_deletion_protection=true` if it was flipped.
4. **Leaf-cert rotation (same CA) is the exception**: it IS staged-safe —
   peers verify each other's leaf against the UNCHANGED `ca.pem`, so the
   "Staged rollout" below applies verbatim.
5. **CA rotation** has no dual-trust path here (`QDRANT__TLS__CA_CERT` is a
   single file and nodes trust one CA): treat it as a full-cluster restart
   (step 2). With a 10-year CA this is a rare maintenance event.

- **D7:** move the key into Secrets Manager, delivered as an ECS task
  secret, and stop injecting via `user_data` (state no longer carries it).

### Staged rollout — image / AMI / leaf-cert changes (one node at a time)

`user_data_replace_on_change = true` marks BOTH instances for replacement on
any user_data change. The instances deliberately carry **no Terraform
`prevent_destroy`** (only the state-bearing EBS volumes do), and the EC2
termination guard is var-driven — so the replacement path is executable,
staged secondary-first (Qdrant replication keeps every shard served by the
other node while one side replaces). **Scope: changes whose new state is
peer-compatible with the old state — image bumps, AMI rolls, leaf certs
(same CA). NOT api-key or CA changes** (see the rotation section above:
those need both nodes to switch together).

1. **Preliminary apply (guards down):** in tfvars set
   `qdrant_deletion_protection = false`, then `./tf.sh apply` — an in-place
   `disable_api_termination` attribute update; nothing is replaced yet.
2. **Replace the secondary only:**
   `./tf.sh apply -target='aws_instance.qdrant_secondary' -target='aws_volume_attachment.qdrant_storage["secondary"]'`
   — the old secondary stops (`stop_instance_before_detaching`), the volume
   survives (its own `prevent_destroy`), the new secondary re-attaches the
   SAME volume by ID, boots at the SAME pinned IP, and re-joins the primary.
3. **Verify re-join:** run the C4 smoke (below) — `/cluster` must show BOTH
   peer URIs and `raft_info.pending_operations == 0` again.
4. **Replace the primary:** same targeted apply for
   `qdrant_primary` + its attachment. The secondary is already on the new
   image/cert, so the cluster keeps quorum through the swap.
5. **Verify** (smoke) + **marker check:** a file written to
   `/qdrant/storage/` before step 2 must still exist after step 4 — proof the
   retained volumes carried the data through both replacements.
6. **Guards back up:** restore `qdrant_deletion_protection = true` and apply.

An AMI roll (the SSM parameter is AWS-maintained and advances with security
updates) shows up as a normal replacement plan — run the same flow. A
plain `terraform apply` (both nodes at once) is *possible* after step 1 but
briefly drops single-node redundancy; the staged flow is the reviewed path.

### Teardown (break-glass)

1. In tfvars set `qdrant_deletion_protection = false` and run `./tf.sh apply`
   FIRST (the preliminary apply — clears `disable_api_termination` in place;
   the destroy cannot terminate the instances while the guard is up).
2. Edit `qdrant.tf` and flip the `aws_ebs_volume.qdrant_storage`
   `lifecycle.prevent_destroy` block to `false` (the explicit break-glass code
   change — Terraform forbids a variable here; mirrors `rds.tf` /
   `elasticache.tf` / `s3.tf`. The instances carry no `prevent_destroy` by
   design — see "Staged rollout").
3. `./tf.sh destroy` (or targeted destroy).
4. Revert the `prevent_destroy` edit and re-raise
   `qdrant_deletion_protection` before re-applying.

### Cost (ap-southeast-2, ballpark)

2 × `t4g.medium` ≈ **$53/mo** + 2 × 50 GB gp3 ≈ **$8/mo** + AWS Backup
snapshots (~$0.05/GB-mo, ~$5/mo at 30d × 2 volumes) ≈ **~$66/mo** — plus
the NAT flip this PR carries (~$96/mo + $0.045/GB, see the foundation cost
table; it is load-bearing for Phase D regardless).

## Phase C5 — Self-hosted Temporal on ECS

`temporal.tf` provisions the platform's workflow engine as self-hosted
`temporalio/server` (exact-tag pinned, arm64/Graviton) — with **its own
RDS** carrying BOTH databases: `temporal` (RDS creates it at provision via
`db_name`) and `temporal_visibility` (**SQL standard visibility since
#274, Oct 2026** — schema applied by the bootstrap task with
ENABLE_ES=false; the dedicated OpenSearch visibility domain is RETIRED and
destroyed). No shared resources with C1/C3 — pattern reuse only.

**Decisions (operator, 2026-08-18; updated Oct 2026 cost program):** D1 —
this file creates the **ECS cluster** (`prossima-prod-ecs`); **D2 reuses
it** for the app tasks. D2 sizing — `db.t4g.small`, **single-AZ + 7d
backups** since #272 (was Multi-AZ; re-hydration triggers on record). D3 —
visibility ran on a `t3.small.search ×2` domain until #274 retired it onto
the temporal_visibility Postgres DB. D4 — **plaintext in the VPC**:
the server serves 7233 plaintext; app clients opt in via
`TEMPORAL_MTLS=off` (explicit only — never inferred; env-check warns at
boot). "TLS everywhere" in the GO gate is scoped to internet-facing
endpoints; this is the documented exception.

**D4-adjacent posture (do not "fix" drive-by):** the (retired #274)
visibility domain carried no FGAC, and the Temporal RDS pins
**`rds.force_ssl=0`** — auto-setup's Postgres client doesn't negotiate TLS.
Isolation
= VPC-private subnets + task-SG-scoped security groups + CMK at rest. Server
mTLS + PG TLS are the recorded post-cutover hardening items.

**Secrets — simpler than C2/C3/C4:** the RDS master password is
**RDS-managed** (`manage_master_user_password`) — never in TF state, no
`TF_VAR_*`, no `.env.aws-prod-temporal.local`. ECS injects it from the
RDS-managed secret (`:password::` field extract) via the execution-role grant.
The secret **rotates every 30 days** (Oct 2026 #308; was the 7-day RDS-managed
default — the interval lives on the SECRET's Secrets Manager RotationRules,
not in Terraform or the RDS API; see the runbook note in temporal.tf) — a rule →
Lambda → redeploy path keeps the task in step
(**"Password rotation & recovery"** below).

### Pre-apply (operator)

Nothing secret to generate — the RDS-managed password covers it. The
required tfvars pins are committed. Then the usual:

```bash
./tf.sh plan    # expect adds only (SGs, RDS, OpenSearch, ECS cluster/task/service) — 0 destroy
```

### After `terraform apply` — DoD verification (issue #11)

The Temporal frontend is VPC-private; there is no LB (by design). The
"endpoint" is the task ENI's private IP. Self-proving via the temporal CLI
through an SSM bastion (no Cloud Map/ECS machinery — that is D5's
acceptance):

```bash
# (1) Task IP. The task must be RUNNING first (first boot pulls the image and
#     runs DB/ES schema setup — give it ~2-5 min). NOTE the key casing:
#     DescribeTasks attachment details use `privateIPv4Address` (capital V) —
#     `privateIpv4Address` silently matches nothing.
TASK_ARN=$(aws ecs list-tasks --cluster prossima-prod-ecs \
  --service-name prossima-prod-temporal --query 'taskArns[0]' --output text)
TEMPORAL_TASK_IP=$(aws ecs describe-tasks --cluster prossima-prod-ecs \
  --tasks "$TASK_ARN" \
  --query 'tasks[0].attachments[0].details[?name==`privateIPv4Address`].value | [0]' \
  --output text)

# (2) Reach it from the laptop: launch the C1 SSM bastion (Phase C1 "Operator
#     steps"), then port-forward local 7233 -> $TEMPORAL_TASK_IP:7233. Run in
#     its own shell; stays open.
aws ssm start-session --target "$BASTION_ID" \
  --document-name AWS-StartPortForwardingSessionToRemoteHost \
  --parameters "{\"host\":[\"$TEMPORAL_TASK_IP\"],\"portNumber\":[\"7233\"],\"localPortNumber\":[\"7233\"]}"

# (3) CLI proofs — run these ON THE LAPTOP (the same host the tunnel binds;
#     the bastion is only the relay — its loopback cannot reach the laptop's
#     127.0.0.1). Install the CLI once on the laptop:
#     `curl -sSf https://temporal.io/cli | sh`.
#     Plaintext per D4 — TLS is explicitly disabled for the smoke.
temporal operator cluster health --address 127.0.0.1:7233 --tls-disable    # serving: true
temporal operator namespace describe default --address 127.0.0.1:7233 --tls-disable

# DoD "a CLI-executed workflow reaches Running": start one (no worker → it
# stays Running, which is the point), observe it, then clean up.
temporal workflow start --workflow-id c5-smoke \
  --task-queue c5-smoke --type c5smoke \
  --address 127.0.0.1:7233 --tls-disable
# describe (NOT show — show prints event history, describe prints the status)
temporal workflow describe --workflow-id c5-smoke --address 127.0.0.1:7233 --tls-disable \
  | grep -i "running" || { echo "SMOKE FAIL: not Running"; exit 1; }
temporal workflow terminate --workflow-id c5-smoke --address 127.0.0.1:7233 --tls-disable

# DoD "search-attribute list shows all 3" (register first — one-time, ever):
temporal operator search-attribute create \
  --address 127.0.0.1:7233 --tls-disable \
  --name connectorId --type Int \
  --name conversationId --type Text \
  --name workspaceId --type Text
#     Assert the count — `grep | wc -l` alone would exit 0 on ZERO matches.
ATTR_COUNT=$(temporal operator search-attribute list --address 127.0.0.1:7233 --tls-disable \
  | grep -cE "connectorId|conversationId|workspaceId")
test "$ATTR_COUNT" -eq 3 \
  || { echo "SMOKE FAIL: expected 3 search attributes, found $ATTR_COUNT"; exit 1; }
```

### Password rotation & recovery

The RDS-managed master secret **rotates every 30 days** (Oct 2026 #308; was
the AWS 7-day default — the interval is NOT settable through Terraform or the
RDS API; the knob is the secret's Secrets Manager RotationRules:
`aws secretsmanager rotate-secret --secret-id <rds-managed-arn>
--rotation-rules AutomaticallyAfterDays=30`, re-apply if the instance is ever
recreated). ECS resolves a task's `secrets` **only at container start**, so
the rotation needs a redeploy path:

- **Automatic (the fix):** the rotation moves the secret's `AWSCURRENT`
  staging label → EventBridge rule `prossima-prod-temporal-db-rotation`
  (native `Secret Label Updated` event, **resource-scoped to this secret's
  ARN only** — the C1 app-DB secret rotates on the same cadence and must not
  trigger this) → Lambda `prossima-prod-temporal-rotation-redeploy` →
  `ecs:UpdateService --force-new-deployment` (the one permission it holds,
  on this one service). The replacement container re-resolves `POSTGRES_PWD`
  at boot. Expect a brief single-task restart (seconds; workflow starts
  pause and workers retry — same accepted family as the D3 outage posture).
- **Staleness window:** between the label move and the redeploy, the running
  task's *new* DB connections would fail auth (existing pool connections
  survive). The event fires within seconds, so the window is small.
  **Fallbacks:** any container restart re-resolves secrets (a crashed task
  self-heals on reboot), and manual recovery is one command:
  `aws ecs update-service --cluster prossima-prod-ecs --service prossima-prod-temporal --force-new-deployment`.
- **Failed rotations are non-events:** if rotation *fails*, `AWSCURRENT`
  never moves — no event, no redeploy, and the old password stays valid
  (no outage). Watch the Lambda's log group
  (`/aws/lambda/prossima-prod-temporal-rotation-redeploy`) if you suspect
  rotation trouble.

**Manual test (post-apply, harmless — just triggers a rolling redeploy):**

```bash
SECRET_ARN=$(terraform output -raw temporal_rds_master_secret_arn)
aws lambda invoke \
  --function-name prossima-prod-temporal-rotation-redeploy \
  --payload "{\"resources\":[\"$SECRET_ARN\"],\"detail\":{\"labelUpdated\":\"AWSCURRENT\"}}" \
  --cli-binary-format raw-in-base64-out /dev/stdout
# then confirm a second deployment appears and takes over:
aws ecs describe-services --cluster prossima-prod-ecs --services prossima-prod-temporal \
  --query 'services[0].deployments[].[status,runningCount]' --output table
```

### D2 wiring handoff

`TEMPORAL_ADDRESS=<task-ip>:7233` (task ENI IP from the DoD block above; it
moves on redeploys until **D5 Cloud Map** gives it a stable name) and
`TEMPORAL_MTLS=off`. ALL FOUR namespace vars map to the self-hosted
`default` namespace — `TEMPORAL_NAMESPACE`, `TEMPORAL_AGENT_NAMESPACE`,
`TEMPORAL_CONNECTORS_NAMESPACE`, `TEMPORAL_RELOCATION_NAMESPACE` (the full
`temporalWorkspaceToEnvVar` map; missing any of them throws in prod for that
codepath). The app task SGs are granted 7233 ingress against the
`temporal_task_security_group_id` output.

### Teardown (break-glass)

The Temporal RDS carries `prevent_destroy` (workflow history is not
reproducible from any other store). Teardown = flip it to false IN CODE and
set `temporal_db_deletion_protection=false` + `temporal_db_skip_final_snapshot=true`
in tfvars, apply, then destroy. (The retired #274 visibility domain had
NO prevent_destroy deliberately — derived data; it is now simply gone.)

### Cost (ap-southeast-2, ballpark)

`db.t4g.small` single-AZ ≈ **$25/mo** (#272; was Multi-AZ $50) + 20 GB
gp3 ≈ **$2/mo** + SQL visibility on the same instance (no extra cost;
#274 removed the old `t3.small.search ×2` ≈ $53 + $4 EBS) + Fargate
1 vCPU/2 GB arm64 (1 task, ~730 h) ≈ **$22/mo** ≈ **~$49/mo**.

## Phase D1 — Public ALB (internet TLS entry point)

What exists after this phase: an internet-facing ALB in the public subnets
terminating TLS 1.2+ on the **ISSUED** ACM cert (`route53.tf` —
`app.prossimatech.com` + wildcard; since 2026-08-29 a SECOND dedicated cert
for `connectors.prossimatech.com` rides the same 443 listener via
`aws_lb_listener_certificate` — SNI selects it, see CHANGELOG V2.3),
forwarding everything to the front-api
target group (EMPTY until D2 — no targets exist prior), with an 80→443
redirect listener, access logs to a dedicated S3 bucket, and the outputs D2
consumes (`alb_dns_name`, `alb_zone_id`, `alb_security_group_id`,
`front_api_target_group_arn`). The ALB's `idle_timeout` is 3600s (the 60s
default would cut SSE chat streams during long model pauses), and
`aws_acm_certificate_validation` (route53.tf) gates the 443 listener on the
cert being ISSUED.

Scope gates — deliberately NOT here: ECS services/task definitions (**D2**),
WAF (**F1**), CloudFront (**C7-infra** fronts the public S3 bucket only,
never the app), apex-domain records (Hostinger owns the apex), and
**connectors' public ingress** (canonical decision text = D1-4 in
`alb.tf`) — connectors runs a web process on port 3002
whose webhook routes must be publicly reachable (`CONNECTORS_PUBLIC_URL`),
so it gets its own target group + host rule on the 443 listener in **D2**
(hostname `connectors.prossimatech.com` — parent-zone name + cert SAN,
revised 2026-08-29 because Hostinger never serves `app.*` records from
the domain panel; decision recorded on #13/#112). Inter-service traffic
stays private (D5 Cloud Map).

**D2 health-check contract (settled in the #82 review; canonical text =
the HEALTH-CHECK CONTRACT block in `alb.tf`):** the ALB target
group probes `/api/healthz/ready` — the SHALLOW readiness route that by
design checks NO dependencies (it 503s only during shutdown, which is the
drain signal); a DB/Redis blip must not pull every target at once. The
dependency gate is `/api/healthz/startup` (Redis + DB) — ECS has no
K8s-style startup probe, so D2 pairs `health_check_grace_period` with the
ALB check and its DEPLOY verification asserts `/startup` → 200 before
declaring the service live. Drain: D2's entrypoint wires SIGTERM →
`markShuttingDown()` (no ECS analog to the K8s preStop HTTP hook), making
`/ready` return 503 while in-flight SSE drains inside the 300s
`deregistration_delay` (container `stop_timeout` must stay ≤ it).

### Pre-apply (operator)

None new — D1 adds NO secrets (the cert is already ISSUED live). Plan/apply
still need the usual full env (the whole config plans together):

```bash
set -a; source .env.aws-prod-opensearch.local; source .env.aws-prod-qdrant.local
export TF_VAR_redis_auth_token="$(grep -oE '[0-9a-f]{48}' .env.aws-prod-redis.local)"; set +a
cd infra/aws
./tf.sh plan
```

**Plan expectation (2026-08-19):** the FULL plan shows `17 to add, 0 to
change, 4 to destroy` — the 4 destroys are NOT D1. They are PR #78's
pending Qdrant instance replacement (the XFS label fix `qdrant-storage` →
`qdrant-store`: the live instances launched 2026-08-19 with the broken
14-char label; the volumes were manually repaired with the correct label
the same day, but no apply re-converged Terraform state — so every full
plan wants to replace both instances until #78's **Staged rollout** (Phase
C4 section) runs: flip `qdrant_deletion_protection=false`, apply,
node-by-node targeted applies, restore). A plain full apply would also FAIL
at the terminate step while termination protection is on.

**D1 therefore applies TARGETED (operator decision 2026-08-19)** — all 13
D1 resources are pure adds, so there is no partial-modify risk. Both steps
go through `tf.sh` (it assumes the deploy role and exports creds ONLY to
its child — a raw `terraform` invocation has no credentials), and the
approval gate is the SAVED PLAN you review: applying a saved plan executes
exactly what was reviewed (a state that drifted in between fails safely
as stale). A saved plan can embed sensitive values — protect it and
delete it after:

```bash
for r in aws_security_group.alb \
         aws_s3_bucket.alb_logs \
         aws_s3_bucket_ownership_controls.alb_logs \
         aws_s3_bucket_server_side_encryption_configuration.alb_logs \
         aws_s3_bucket_public_access_block.alb_logs \
         aws_s3_bucket_policy.alb_logs \
         aws_s3_bucket_lifecycle_configuration.alb_logs \
         aws_lb.app \
         aws_lb_target_group.front_api \
         aws_lb_listener.https \
         aws_lb_listener.http_redirect \
         aws_route53_record.app_alias \
         aws_acm_certificate_validation.app; do
  TARGS+=("-target=$r")
done
./tf.sh plan -out=d1.tfplan "${TARGS[@]}"   # expect: 13 to add, 0 to change, 0 to destroy
chmod 600 d1.tfplan                          # sensitive until applied
# REVIEW d1.tfplan (this is the approval gate), then:
./tf.sh apply d1.tfplan
rm d1.tfplan
```

### After `terraform apply` — DoD verification (issue #13)

> ✅ **COMPLETED + VERIFIED 2026-08-21** (issue #13 closed): cert
> CN=app.prossimatech.com (Amazon, expires Mar-2027), HTTPS → 503 over
> HTTP/2 on all 3 ALB IPs, :80 → 301 https, public DNS live via the
> Hostinger CNAME. Steps below kept as the reproducible recipe.

**The D1 DoD is the LISTENER answering TLS with the issued cert.** HTTP 200
comes only after D2/D4: with no targets registered, a request through the
listener returns **503** (an ALB with an empty target group answers 503
"Service Temporarily Unavailable"; 502 is a target-side failure and there
are no targets) — expected and correct pre-D2.

```bash
cd infra/aws

# (1) The 443 listener serves the ISSUED cert. The cert covers
#     app.prossimatech.com (+ wildcard), NOT the ALB's amazonaws.com name —
#     present the right SNI via -servername. (terraform output goes through
#     tf.sh: remote-state reads need the deploy role, same as plan/apply.)
openssl s_client -connect "$(./tf.sh output -raw alb_dns_name):443" \
  -servername app.prossimatech.com </dev/null 2>/dev/null \
  | openssl x509 -noout -subject -issuer -dates
# Expect: subject=CN = app.prossimatech.com, issuer=Amazon, valid dates.

# (2) A request through the TLS listener (expect 503 pre-D2). Probe via the
#     APP hostname + SNI (--resolve): the listener's only cert covers
#     app.prossimatech.com, so a client SNI of the ALB's amazonaws.com DNS
#     name fails the TLS handshake before any HTTP happens:
ALB=$(./tf.sh output -raw alb_dns_name)
curl -sv --resolve "app.prossimatech.com:443:$(dig +short "$ALB" | head -1)" \
  https://app.prossimatech.com/api/healthz 2>&1 | tail -5
# Expect: TLS handshake OK (issuer Amazon), then HTTP 503 (no registered
#         targets).
# (If dig/curl time out, retry — this WSL2 host's egress flaps; the ALB is
# fine if step 1 succeeded.)

# (3) Port 80 redirects to 443:
curl -sI "http://$ALB/" | head -3
# Expect: 301 Moved Permanently + Location: https://...

# (4) Access logs arrive (delivered in ~5-min buckets, gzipped):
aws s3 ls "s3://prossima-prod-alb-logs-372303522230/alb/AWSLogs/372303522230/" --recursive | tail -3
```

### THE Hostinger record (the ONE operator step after apply)

> ✅ **DONE 2026-08-21** — `app` → `prossima-prod-alb-521220179.ap-southeast-2.elb.amazonaws.com`.
> Note for posterity: do NOT confuse this with the ACM validation CNAME
> (`_hash.app → _hash.acm-validations.aws`) that also lives in the editor —
> that one MUST STAY (cert renewals). One false start happened exactly there.

In the Hostinger DNS editor for `prossimatech.com`, add exactly one record:

| Field | Value |
|---|---|
| Type | `CNAME` |
| Name | `app` |
| Value | `<output alb_dns_name>` (e.g. `prossima-prod-alb-<digits>.ap-southeast-2.elb.amazonaws.com`) |

Their editor offers A/MX/AAAA/CNAME/SRV/TXT/CAA — CNAME is supported;
default TTL is fine. Once it propagates (usually minutes),
`https://app.prossimatech.com` hits the ALB (503 until D2/D4, by design).

The record does NOT conflict with the dormant Route53 zone (`route53.tf`)
— that zone answers nothing while undelegated.

**Future full-domain transfer (corrected in the #82 review — a child
zone's records do NOT become authoritative by moving the parent):** if
prossimatech.com is ever transferred to Route53, the order is:

1. Create the `prossimatech.com` zone in Route53 and repoint the registrar
   NS to it.
2. In that NEW parent zone, delegate the subdomain: an NS record set for
   `app.prossimatech.com` → the four nameservers of the existing child
   zone (output `app_zone_nameservers`). NOW the in-zone alias
   (`alb.tf` §6) goes live.
3. Only then delete the Hostinger `app` CNAME (delegation-first order —
   deleting it before step 2 creates a resolution gap).

   Alternative: skip delegation — drop the child zone entirely and
   re-create the alias A record inside the parent zone.

### Teardown (break-glass)

The ALB has AWS-level deletion protection (`alb_deletion_protection` in
tfvars, default `true`) and deliberately NO Terraform `prevent_destroy`
(stateless compute — the DNS name is the only thing at stake). To destroy:
set `alb_deletion_protection = false` in tfvars, apply, then destroy.
Remember the Hostinger CNAME orphans when the ALB (and its DNS name) dies.

**The ALB-logs bucket will fail a naive destroy with `BucketNotEmpty`** —
it has no `force_destroy` (deliberate: silent log deletion on every
destroy would be worse than a loud failure) and holds up to 90d of
lifecycle-retained access logs (unversioned — one pass empties it). Two
valid dispositions:

1. **Retain (default posture).** The logs are operational telemetry and
   may simply outlive the ALB. Destroy the D1 resources excluding the
   bucket (`-target` the rest, or remove it from state), and delete the
   bucket later — lifecycle expiry empties it within 90d of the last
   write, after which it destroys cleanly.
2. **Delete now (explicit).** Empty it first, then destroy:
   ```bash
   aws s3 rm "s3://$(./tf.sh output -raw alb_logs_bucket_name)" --recursive
   ```
   (`aws s3` uses HTTPS, so the bucket's TLS-deny policy is satisfied.)

### Cost (ap-southeast-2, ballpark)

ALB ≈ **$17/mo** + LCU usage (negligible at beta traffic) + gzipped access
logs (cents at beta scale) ≈ **~$20/mo**.

## Phase D2 — App services on ECS (`ecs_app.tf`)

What exists: **SEVEN services** — core-api, oauth, connectors,
**connectors-workers** (#90, same image, `start:worker` command override),
front-api, front-workers, and **tika** (#104, the digest-pinned
text-extraction service behind `tika.prossima.internal:9998`) — as Fargate
(X86_64; the ECR images are linux/amd64-only) task definitions + services
on the **REUSED C5 cluster** (`prossima-prod-ecs`), wired to every Phase C
store, addressable inter-service via the Cloud Map private zone
`prossima.internal` (which also carries `temporal.prossima.internal:7233`
since #111), with front-api registered into the D1 target group (the piece
that turned the ALB's 503 into 200 — live 2026-08-21). **egress-proxy is
deliberately NOT here** (E6 owns its AWS deployment: GCS-only policy auth
at boot, cargo-run dev image, TLS file mounts — code-verified 2026-08-21);
**LiteLLM stays D5** (its 11 endpoints are DE-REGISTERED until then, #102 —
a registered-but-undeployed LiteLLM endpoint wins the region sort and
routes chat to an unresolvable name).

Core runs `STORAGE_BACKEND=s3` since #88 (the Rust `file_storage` module —
tables, table-updates replay, data-source documents, sqlite CSVs — via the
core task role on the 3 core-owned buckets incl. the `table-updates`
bucket). `DISABLE_SANDBOX_TOOLS=true` ships on the front family (#105)
until E6: the Computer/code-exec tools are VISIBLY off instead of failing
per use. `TEXT_EXTRACTION_URL` on every consumer family points at tika.

### Decisions (operator-approved 2026-08-21)

- **Secrets**: 4 D2-family Secrets Manager JSON shells
  (`prossima-prod-secret-{front,core,oauth,connectors}`) created EMPTY by
  Terraform, plus the single-key `prossima-prod-secret-temporal-datadog`
  (#84 — the temporal FireLens/DD_API_KEY; its populate family was removed
  by the Datadog removal #388 and #389 destroys the secret — since then an
  inert remnant) — no versions in TF,
  so zero secret values ever enter state or plan text. The operator
  populates them once via `scripts/populate_d2_secrets.sh` (reads the
  gitignored `.env*` files + terraform outputs; composes the two `rediss://`
  URIs; fails loudly on placeholder/localhost values; `--dry-run` prints key
  names + sources only). Task defs inject keys via `valueFrom =
  "<arn>:<key>::"`. Referenced-but-absent keys fail the task at start —
  the intended bootstrap gate. `scripts/check_d2_secret_contract.sh`
  (offline contract test) proves the task-def `secrets` blocks and the
  script's REQUIRED lists stay set-equal per family — run it after any
  edit to either file. **Why not the C5 RDS-managed-secret
  precedent**: no service composes DSNs from parts (full `postgresql://` /
  `rediss://` URIs are the unit), the master secret rotates every 30d (Oct 2026
#308) while
  ECS resolves only at container start, and the apps connect as
  `prossima_app` (operator-held) — not `postgres`.
- **Cloud Map pulled forward from D5**: `CORE_API`/`CONNECTORS_API`/
  `OAUTH_API` are prod-fatal on front-api and ENI IPs move per redeploy.
  D5's remainder = the LiteLLM service + `PREFERRED_LLM_HOST` wiring.
- **`DISABLE_API_KEY_CHECK=true`** on core + oauth (v1): the `API_KEYS`
  contract is a FILE PATH to a JSON key list, unsatisfiable through ECS env
  without file mounts; both services are VPC + SG internal and the current
  GCP deploys run the same flag. D7/F own real keys.
- **Images `:latest`**: repos are `IMMUTABLE_WITH_EXCLUSION` with `latest`
  the one movable tag (rolled per main push since #85). Deploy after a
  merge = **migration gate first**, then `aws ecs update-service
  --force-new-deployment` — `scripts/deploy_gate.sh deploy ...` wraps both
  (see "Migration pre-deploy gate" below). F2 owns digest pinning +
  CodeDeploy.

### Migration pre-deploy gate (D4 — #16)

Migrations run BEFORE the new service code is live, and a migration failure
BLOCKS the deploy. The gate is `scripts/deploy_gate.sh` + the three
RUN-TASK-ONLY task definitions in `ecs_app.tf` §(10)
(`prossima-prod-{core,connectors,front}-migrate`). **The gate is STEP 1 OF
EVERY DEPLOY** — both image-roll deploys and `tf.sh` applies that change
task defs (services pin task-def ARNs, so such an apply rolls the service).

- **One-shot deploy (image roll)** — gate → roll → wait stable →
  post-deploy:
  ```bash
  ./scripts/deploy_gate.sh deploy core oauth connectors connectors-workers \
    tika litellm web-session front-api front-workers
  ```
  A **subset** roll (`deploy core front-api`, `deploy core`, …) skips any
  post-deploy family whose complete schema-consumer set is not in the roll
  (connectors migrations need connectors **and** connectors-workers; front
  migrations need front-api **and** front-workers) — contract migrations
  must never meet still-old consumers. The skip is a loud warning; complete
  the roll to unblock the deferred migrations.
- **Granular (Terraform-driven deploys) — TWO STAGES with the gate between
  them.** The gate must gate the migration revisions THIS deploy will use:
  running it before the apply would test the previous revisions while the
  apply registers new ones and rolls the services ungated. So the migration
  task definitions are applied first (registering their new revisions),
  gated, and only then does the rest of the apply roll services.
  1. **Stage 1 — register the migration revisions.** A saved-plan apply
     targeted at ONLY the three run-task-only task definitions (no service
     is touched, nothing rolls):
     ```bash
     ./tf.sh plan -out=d4-stage1.tfplan \
       -target=aws_ecs_task_definition.core_migrate \
       -target=aws_ecs_task_definition.connectors_migrate \
       -target=aws_ecs_task_definition.front_migrate
     chmod 600 d4-stage1.tfplan        # review the plan, then:
     ./tf.sh apply d4-stage1.tfplan && rm d4-stage1.tfplan
     ```
  2. **The gate.** `./scripts/deploy_gate.sh pre-deploy` resolves each
     family's exact task-definition ARN and runs THAT revision (the ARN is
     logged — the record of what was gated): `init_db` (both Postgres
     stores) + front/connectors `migrate.js --command pre-deploy
     --execute` as ECS run-tasks, polled to STOPPED, non-zero exit on any
     failure (or timeout, or a container that never started). **Do not
     proceed while it fails.**
  3. **Stage 2 — the rest of the apply.** Plan FRESH — every saved plan is
     stale after stage 1's state write — with the targets your change needs
     (including the SERVICES whenever their task defs change, so the new
     revisions actually activate). If your change ALSO alters migration
     task-def configuration, that belongs in stage 1 (re-run the gate after
     registering it — never roll services on ungated migration config):
     ```bash
     ./tf.sh plan -out=d4-stage2.tfplan <your -target list>
     chmod 600 d4-stage2.tfplan        # review, then:
     ./tf.sh apply d4-stage2.tfplan && rm d4-stage2.tfplan
     ```
  4. **Wait for the rolls — required before post-deploy.** Terraform
     returns when a roll is INITIATED, not completed (no service sets
     `wait_for_steady_state` — deliberately, so applies never hold the
     state lock through in-flight deployments), so old tasks can still be
     serving the instant the apply returns:
     ```bash
     ./scripts/deploy_gate.sh wait core oauth connectors connectors-workers \
       tika litellm web-session front-api front-workers
     ```
     List every service the apply could have rolled (stability waits
     return quickly when nothing is moving).
  5. `./scripts/deploy_gate.sh post-deploy` — post-deploy migrations (after
     the new code is live): the same two Node families with a
     `--command post-deploy` run-task override.

  Pure image rolls (`deploy_gate.sh roll` / `deploy`) involve no apply: the
  gate runs the currently-registered migration revisions. The images those
  revisions reference are the movable `:latest` tags — digest pinning is F2
  (#28), explicitly deferred there.

Mechanics: the run-tasks inherit the services' network configuration (read
live from the front-api service — subnets/SG never drift), DSNs are
injected by the ECS execution role from Secrets Manager (nothing secret
passes through argv — and the Node migration runner further hands psql its
connection via libpq child-env variables, with sanitized errors, so a
failing migration cannot leak the DSN into CloudWatch logs), logs land in
the family's log group under the `migrate` stream prefix. The core
execution role reads the `oauth` secret for `OAUTH_DATABASE_URI` (the one
D4 IAM change; `d2_execution` carries `secrets` lists since D4). All
failure modes (failed exit, missing exit code, timeout — which STOPS the
in-flight task, run-task refusal, unknown service names) are pinned by
`scripts/test_deploy_gate.sh` — run it after touching the script.

`init_db` itself fails loudly (non-zero exit) when either DSN is missing or
empty (`require_database_uri` in `core/src/stores/db.rs`) — the pre-D4
silent no-op (`print!`, exit 0) is gone.

### Readiness probe trends (D3 follow-up #134)

Every `/ready` probe emits its duration + outcome (`ok` | `error` |
`timeout`), service- and dependency-tagged:

- **connectors** (has the datadog-agent sidecar): StatsD metrics
  `healthz.ready.duration_ms` (distribution — the name front-api's probe
  established) and `healthz.ready.outcome` (counter — new), tags
  `{service, dependency, outcome}`, plus `healthz.ready.shutdown` on the
  drain path (front-api's probe emits that one too).
- **core-api / oauth** (D8 gave them logs-only datadog, no sidecar): a
  stable structured log line — `readiness_probe` with fields
  `service`, `dependency`, `outcome`, `duration_ms`. The dependency is
  one of `database` (gating), `redis` | `elasticsearch` | `qdrant`
  (reporting-only, D3 follow-up #135), or `none` on the drain arm.

  **Where the lines land (D8 firelens shape):** the app containers' logs
  ship DIRECTLY to Datadog via the firelens router — the
  `/aws/ecs/prossima-prod-*` CloudWatch groups carry only the ROUTER's
  own logs. The trend query for core/oauth is therefore a Datadog log
  query, e.g. `message:"readiness_probe" service:(core OR oauth)` grouped
  by service/outcome, with avg/max `duration_ms` facets for the slowness
  trend. (Run it in the Datadog UI: the logs READ API requires a Datadog
  application key — the repo provisions only the ingestion API key in
  `prossima-prod-secret-datadog`, which the v2 search endpoint rejects
  with Unauthorized.) The CloudWatch Logs Insights equivalent — valid only for a
  future family whose app logs route to CloudWatch instead of Datadog:

  ```
  fields @timestamp, service, dependency, outcome, duration_ms
  | filter message = "readiness_probe"
  | filter service in ["core", "oauth"]
  | stats avg(duration_ms) as avgMs, max(duration_ms) as maxMs,
         sum(outcome = "error") as errors, sum(outcome = "timeout") as timeouts,
         sum(outcome = "shutdown") as drains
    by service, bin(5m)
  ```

  (core/oauth log JSON via `tracing_subscriber` fmt-json: the message is
  the `message` key and the probe fields are top-level. `outcome=shutdown`
  samples are the #138 drain window — SIGTERM was seen, no dependency was
  probed, `dependency=none`.)

  **Dependency inventory + gating decision (D3 follow-up #135).** The 503
  predicate on every service is `failed` alone. `degraded` — failed but
  reporting-only — appears in the additive `degraded` field of the
  `/ready` body and in the tables below, and NEVER gates:

  | Service | Dependency | Used for | Tier | Probe | Gating |
  |---|---|---|---|---|---|
  | core | Postgres | all persistence | hard-fail | `SELECT 1` (D3) | **gates** (unchanged) |
  | core | Redis (`REDIS_URI`) | table-upsert queue/hash + upsert/truncate locks | degrade — table upserts fail, rest of the API serves | `PING` (#135) | report-only |
  | core | Elasticsearch | search/nodes indices | degrade — search fails, rest serves | ping `HEAD /`, 2xx-gated (#135) | report-only |
  | core | Qdrant | data-source vector storage | degrade — data-source ops fail, rest serves | list-collections (#135) | report-only |
  | oauth | Postgres | connection/credential store | hard-fail | `SELECT 1` (D3) | **gates** (unchanged) |
  | oauth | Redis (`REDIS_URI`) | rslock locks: connection finalize + token refresh | degrade — those flows 5xx, auth/CRUD serve | `PING` (#135) | report-only |
  | front-api | — | check-nothing BY DESIGN — the counterweight | — | none | unchanged |
  | connectors | Postgres | its only hard local dependency | hard-fail | `/ready` (D3) | **gates** (unchanged) |

  Notes: core's `REDIS_CACHE_URI` cache layer is inert in production (the
  var is unset on core's task definition — only `REDIS_URI` ships), hence
  no cache-redis probe. Redis TLS landed long ago (#89) — the old
  "known-degraded until the TLS crate issue" aside is obsolete; the probe
  exercises the same TLS-capable client the locks use. The ES ping counts
  as ok only on 2xx: the elasticsearch transport returns Ok for ANY HTTP
  status, and a 401/5xx Elasticsearch means search is broken — an
  `outcome=error dependency=elasticsearch` row can be exactly that (the
  status rides the warn log), not a network failure.

  **Promoting a dependency to gating** is a future per-dependency
  decision, deliberately not taken here: promote only when these trend
  tables show sustained failure (beyond the ~5-minute healthCheck retry
  window) with user-visible impact that in-place recovery does not ride
  out, AND removing tasks from rotation would help rather than amplify
  the outage. Every promotion must cite the incident data that motivated
  it.

### Readiness probes (`/ready` — D3 #15): apply ORDER matters

core-api, oauth, and connectors serve a substantive `/ready` (a real
dependency round-trip within 2s; 503 names the failed dependency). Core and
oauth gate on it through their **ECS container health checks** (curl
`:3001`/`:3006/ready`); connectors gates through its **ALB target group**
(path `/ready`, interval 15s). The trivial `GET /` stays as each route's
liveness marker.

**Why the apply must be staged:** the container-check changes ride NEW
task-def revisions — a task's check flips exactly when the task running the
new revision starts, so core/oauth are self-consistent by construction. The
connectors TG path is NOT: it flips for the ALREADY-RUNNING task the moment
the TG apply lands, and the running connectors task still serves the old
image (the `/ready` code ships in the IMAGE; connectors' task def did not
change in D3). Unordered, the TG sees 404 → unhealthy → ECS replaces a
healthy task — an avoidable ~60-90s unhealthy window plus one kill cycle.

**The staged order** (single operator session; every stage via the tf.sh
saved-plan gate, targets explicit):

1. **Stage A — everything except the connectors TG** (the two new task-def
   revisions + their services + the connectors service grace; the D4
   two-stage flow applies because task defs change — migrate defs first,
   gate, then these):
   ```bash
   ./tf.sh plan -out=d3-a.tfplan      -target=aws_ecs_task_definition.core_migrate      -target=aws_ecs_task_definition.connectors_migrate      -target=aws_ecs_task_definition.front_migrate
   chmod 600 d3-a.tfplan && ./tf.sh apply d3-a.tfplan   # migrate revisions
   ./scripts/deploy_gate.sh pre-deploy                   # gate them
   ./tf.sh plan -out=d3-b.tfplan      -target=aws_ecs_task_definition.core -target=aws_ecs_service.core      -target=aws_ecs_task_definition.oauth -target=aws_ecs_service.oauth      -target=aws_ecs_service.connectors
   chmod 600 d3-b.tfplan && ./tf.sh apply d3-b.tfplan    # services roll
   ./scripts/deploy_gate.sh wait core oauth connectors connectors-workers
   ```
2. **Roll connectors onto the image that serves `/ready`** (its task def is
   unchanged — the roll re-pulls `:latest`; requires the post-merge
   build-aws run to have completed):
   ```bash
   ./scripts/deploy_gate.sh roll connectors connectors-workers
   ./scripts/deploy_gate.sh wait connectors connectors-workers
   curl -fsS http://<connectors-task>:3002/ready   # or via the service: expect {"status":"ready"}
   ```
3. **Stage B — flip the TG path** (now safe: the running target serves
   `/ready`):
   ```bash
   ./tf.sh plan -out=d3-c.tfplan -target=aws_lb_target_group.connectors
   chmod 600 d3-c.tfplan && ./tf.sh apply d3-c.tfplan
   ```

Post-apply DoD: all three `/ready` answer 200 in-VPC; TG healthy. The
503-on-DB-down path is proven by construction (unit-tested classification +
review) — a live failure drill is optional (an instance restart exercises (single-AZ since #272; Multi-AZ failover drill is moot)
it incidentally).

### TEMPORAL_ADDRESS (Cloud Map — #111)

`TEMPORAL_ADDRESS` on every consumer task family is the stable Cloud Map
name `temporal.prossima.internal:7233`. The DNS record follows the
temporal task's ENI across redeploys and the ~monthly (since Oct 2026 #308;
was ~weekly) rotation-Lambda force-deployment — **the old IP-refresh runbook is obsolete** (pre-#111,
tfvars carried the live ENI IP and every temporal restart required
fetch+tfvars+apply+roll). If `temporal.prossima.internal` ever fails to
resolve from a task, check the service's Cloud Map registration
(`aws servicediscovery list-instances --service-id <d2["temporal"] id>`)
rather than tfvars.

### Deploy history (EXECUTED — kept for the record)

- **2026-08-21**: the original two-stage deploy below (stage-1 shells →
  populate → stage-2 services) — DoD evidence on issue #14.
- **2026-08-24/25**: the D2 close-out rollouts (PRs #114–#122): OOM relief,
  LiteLLM de-reg, redis TLS, connectors-workers, MCP origin, commit hash,
  sandbox kill-switch, env-check coverage, worker supervision, the tika
  service, and the core S3 storage port.
- **2026-08-25**: PR #84 merged + its convergence apply — the temporal
  FireLens/Datadog stack is now FULLY managed (group + task + secret +
  policy), the tf.sh temporal park-list is EMPTIED (untargeted applies are
  safe), and #111 put Temporal on Cloud Map (see below). The
  first unrestricted plan since 2026-08-20 ran clean.

The original sequence (historical; `temporal_address` and the TARGETED
constraint are GONE):

1. Create the runtime-override file MODE-SAFE and fill it (the template is
   tracked 0644; the populated copy holds production secrets and the
   script fails closed on group/world-readable sources):
   ```bash
   # from the repo root:
   install -m 600 .env.aws-prod-d2.local.example .env.aws-prod-d2.local
   ```
   Fill the WorkOS prod identifiers + webhook/action secrets + E2B key +
   GITHUB_WEBHOOK_SECRET (placeholders fail the script).
2. **Stage 1** — create the four EMPTY secret shells (nothing else):
   ```bash
   ./tf.sh plan -out=d2-stage1.tfplan -target=aws_secretsmanager_secret.d2
   chmod 600 d2-stage1.tfplan
   # REVIEW d2-stage1.tfplan (approval gate), then:
   ./tf.sh apply d2-stage1.tfplan
   rm d2-stage1.tfplan
   ```
4. Populate: `./scripts/populate_d2_secrets.sh --dry-run` → review key
   sources → run without the flag (writes 4 secrets; safe to re-run).
5. **Stage 2** — everything else. Plan with the usual env (C2/C3/C4
   sources + `TF_VAR_redis_auth_token`), SAVED-PLAN gate (same sequence as
   D1). (Historically TARGETED around the pre-#84 temporal park; the
   park-list in tf.sh is EMPTY since 2026-08-25 — the apply guard remains
   as machinery for any future park.):
   ```bash
   TARGETS=()
   for t in \
     aws_secretsmanager_secret.d2 aws_cloudwatch_log_group.d2 \
     aws_iam_role.d2_execution aws_iam_role_policy.d2_execution \
     aws_iam_role.d2_front_task aws_iam_role_policy_attachment.d2_front_task_s3 \
     aws_iam_role.d2_connectors_task aws_iam_role_policy_attachment.d2_connectors_task_s3 \
     aws_security_group.d2_app_task \
     aws_security_group.rds aws_security_group.opensearch aws_security_group.redis \
     aws_security_group.qdrant aws_security_group.temporal_task \
     aws_service_discovery_private_dns_namespace.app \
     aws_service_discovery_service.d2 \
     aws_ecs_task_definition.core aws_ecs_task_definition.oauth \
     aws_ecs_task_definition.connectors \
     aws_ecs_task_definition.front_api aws_ecs_task_definition.front_workers \
     aws_lb_target_group.connectors aws_lb_listener_rule.connectors_webhooks \
     aws_ecs_service.core aws_ecs_service.oauth aws_ecs_service.connectors \
     aws_ecs_service.front_api aws_ecs_service.front_workers ; do
     TARGETS+=("-target=$t")
   done
   ./tf.sh plan -out=d2.tfplan "${TARGETS[@]}"
   chmod 600 d2.tfplan                          # sensitive until applied
   # REVIEW d2.tfplan (this is the approval gate), then:
   ./tf.sh apply d2.tfplan
   rm d2.tfplan
   ```
6. Watch tasks reach RUNNING + healthy (secrets already exist from step 4,
   so there is no crash-loop window; a task that fails now is a real
   failure — check CW logs).
7. Add the **Hostinger CNAME**: Name `connectors` → `alb_dns_name`
   output — same shape as the working `api` record. (Revised 2026-08-29:
   the original `connectors.app` / connectors.app.prossimatech.com plan
   is DEAD — Hostinger's backend serves `app.*` from its own website
   zone and never serves such records from the domain panel, so the
   parent-zone name + its own cert SAN is the only workable shape; the
   Hostinger subdomain form must NOT be used either — it provisions
   Hostinger hosting, not a DNS record.)

### DoD verification (issue #14)

```bash
# schema sanity first (offline, no AWS): task-def secrets blocks ==
# populate-script REQUIRED lists, per family:
bash infra/aws/scripts/check_d2_secret_contract.sh
aws ecs describe-services --cluster prossima-prod-ecs \
  --services prossima-prod-core prossima-prod-oauth prossima-prod-connectors \
             prossima-prod-connectors-workers prossima-prod-tika \
             prossima-prod-front-api prossima-prod-front-workers \
  --query 'services[].{name:serviceName,running:runningCount,pending:pendingCount}'
# all running=1; CW logs: no crash loops, front-api prints the [env-check] block
aws elbv2 describe-target-health --target-group-arn "$(./tf.sh output -raw front_api_target_group_arn)" \
  --query 'TargetHealthDescriptions[].{state:TargetHealth.State,reason:TargetHealth.Reason}'
curl -sS -o /dev/null -w '%{http_code}\n' https://app.prossimatech.com/api/healthz        # 200
curl -sS -o /dev/null -w '%{http_code}\n' -X GET http://app.prossimatech.com/api/healthz  # 301
# assert the dependency gate (the deploy verification, alb.tf contract):
curl -sS https://app.prossimatech.com/api/healthz/startup                                  # {"status":"ok"}
# secrets: valueFrom ARNs only, zero plaintext:
aws ecs describe-task-definition --task-definition prossima-prod-front-api \
  --query 'taskDefinition.containerDefinitions[].secrets' | grep -c valueFrom
```

### Known-degraded at D2 — ALL RESOLVED in the close-out (2026-08-24/25)

- ~~core tables + data-source document content~~ → **#88 CLOSED**: core's
  Rust `file_storage` module (GCS | S3 behind `STORAGE_BACKEND`) ports the
  tables store, table-updates replay, document blobs, and the sqlite CSV
  downloads; `table-updates` bucket created (core-owned, excluded from the
  front write list); core task role scoped to the 3 buckets. S3
  integration suite ran 3/3 against the prod tables bucket.
- ~~core Redis TLS~~ → **#89 CLOSED**: redis built with
  `tokio-rustls-comp` + webpki roots (rslock inherits — oauth token
  refresh works); the upsert worker's main loop is live evidence of the
  `rediss://` handshake.
- ~~connectors sync workers~~ → **#90 CLOSED**: the connectors-workers
  service (command override) is RUNNING with its task-queue pollers
  registered.

**Still ahead (by design, not degradations)**: the sandbox/code-exec
complex returns with E6 (until then `DISABLE_SANDBOX_TOOLS=true` keeps the
tools visibly off, #105); LiteLLM with D5 (#102's de-registration is the
interim); `S3_PUBLIC_BASE_URL` with C7-infra; the optional-secrets batch
(#108) and the WorkOS-production posture (#112) are operator-gated.

### Teardown (break-glass)

No `prevent_destroy` on D2 resources (stateless services + empty secret
shells). `terraform destroy` removes them; the populated SECRET VALUES
remain in Secrets Manager's 30d recovery window after the shells are
deleted. Remove the Hostinger `connectors.app` CNAME when removing the TG.

### Cost (ap-southeast-2, ballpark)

7 app tasks (core 1/2, oauth 0.5/1, connectors 1/2, connectors-workers
1/2, front-api 1/2, front-workers 1/4-GB since #101, tika 1/4) + temporal
(1/2) ≈ 6×$49 + $25 + $25 + $66 + $49 ≈ **~$460/mo** at one task each
(+ NAT data + the 4 GB workers). Scale-to-zero / spot capacity providers
are F2/F3 levers.

## Phase D5 — LiteLLM proxy service + Bedrock-default routing (#17)

What exists: the **litellm** ECS service (`ecs_app.tf` §7d) — an internal-only
Fargate task (512/1024, X86_64) on the reused cluster running the thin ECR
image `uday/litellm` (pinned upstream digest + the baked
`litellm/config.yaml` with the 11 B2-verified ap-southeast-2 aliases), port
4000, behind Cloud Map **`litellm.prossima.internal`**, container health via
the proxy's own `/health/liveliness` (python urllib — curl is not guaranteed
in the upstream image, the tika lesson). Bedrock access rides the TASK ROLE
(`prossima-prod-litellm-task-role`: `bedrock:InvokeModel` +
`bedrock:InvokeModelWithResponseStream` on
`arn:aws:bedrock:ap-southeast-2:::foundation-model/*` only — every alias is
a native foundation model; if a future alias uses a cross-region inference
profile, its ARN class must be added to the role policy). Caller auth is the
proxy master key, held in the **litellm Secrets-Manager family**
(`prossima-prod-secret-litellm`, key `LITELLM_MASTER_KEY`) and injected into
the front family as `UDAY_MANAGED_LITELLM_API_KEY` — **one source value**
(`LITELLM_MASTER_KEY=` in `.env.aws-prod-d2.local`) feeds both payloads, so
rotation is single-point. The front family env carries
`LITELLM_BASE_URL=http://litellm.prossima.internal:4000/v1` +
`PREFERRED_LLM_HOST=litellm`, and the 11 LiteLLM endpoint classes are
re-registered in the app (restored 2026-09-01 from the de-registration
`71c6c4d`; the sort-regression tripwire is now an exact-set lock on the 11
ids — `front/lib/llms/utils/sort_endpoints.test.ts`).

**STATE 2026-09-02 — stages A+B+C ALL LIVE; chat serving end-to-end.**
A real run (deepseek-chat via the proxy) completed at 13:15Z: LLM success,
agent loop + follow-on workflows green. Model availability on this account:
deepseek-chat / deepseek-v3p2 / mistral-large (native bare ids) WORK;
claude-sonnet-4-6 / haiku-4-5 / opus-4-6 work as admin via `au.` profiles
and serve through the proxy the moment the AWS MARKETPLACE binding lands
(operator-owed: valid payment instrument + one console playground invoke —
Anthropic-on-Bedrock is a Marketplace subscription; until then Claude legs
return INVALID_PAYMENT_INSTRUMENT and the workspace default assistant runs
deepseek-chat). The 5 newest-gen Claude models (sonnet-5/fable-5/opus-5/
opus-4-8/opus-4-7) are ACCOUNT-GATED by AWS ("contact AWS Sales") — mapped
but dark until granted. The rotation Lambda that guards temporal's RDS
password (30-day rotation since Oct 2026 #308) was fixed the same day (PR #151: boto3 ECS wants the literal
camelCase `forceNewDeployment`; + self-healing log-group perms).

**Why the apply order below is load-bearing (incident L4, 2026-08-22):**
host preference is only a region TIEBREAKER in the endpoint sort. Mistral
Large's LiteLLM twin is GLOBAL (the preferred region under
`REGION=us-central1`) while its native twin is EUROPE — so **merely
registering** the endpoints routes Mistral Large to the proxy,
`PREFERRED_LLM_HOST` or not. A registered-but-unreachable proxy = chat hangs
on a dead route. Therefore: proxy deployed + smoke-verified FIRST; the
registrations + preference reach production only at the stage-C roll (they
ride the merged front images — do not roll the front family before stage B
passes).

### Runbook (every apply is a saved-plan targeted apply; assume-role per command)

Prereq: the D5 PR is MERGED and `build-aws` has rebuilt `uday/front-api` +
`uday/front-workers` (the images carrying the 11 registrations) — check
`gh run watch` on the merge commit's Build & Push run (8/8). Stages A/B may
run before or after the merge; **stage C only after it**.

Plan-inventory expectation for the FULL D5 config (fresh plan before any
stage): **12 add / 3 change / 3 destroy** — 9 litellm adds (secret shell,
log group, task role + bedrock policy, execution role + policy, task def,
service, Cloud Map entry) + 3 front task-def replacements
(front-api/front-workers/front-migrate — the new secrets entry + env) +
in-place SG rule (4000 self) + 2 front service ARN updates + 3 old-revision
deregisters (standard ECS accounting). Anything else in the plan = drift;
stop and reconcile first.

1. **Stage A — the litellm secret SHELL only.** Applying the service before
   the secret has a version crash-loops the task at secret resolution (the
   D2 bootstrap lesson — and ECS launch-loop backoff after a crash loop can
   exceed 40 min):
   ```bash
   set -a; source ../../.env.aws-prod-opensearch.local; source ../../.env.aws-prod-qdrant.local
   export TF_VAR_redis_auth_token="$(grep -oE '[0-9a-f]{48}' ../../.env.aws-prod-redis.local)"; set +a
   ./tf.sh plan -out=d5-a.tfplan -target='aws_secretsmanager_secret.d2["litellm"]'
   chmod 600 d5-a.tfplan        # review: exactly 1 add, then:
   ./tf.sh apply d5-a.tfplan && rm d5-a.tfplan
   ```

2. **Operator: generate + populate the master key** (64-hex, never in
   TF/argv/logs):
   ```bash
   cd <repo root>
   openssl rand -hex 32   # append to .env.aws-prod-d2.local as LITELLM_MASTER_KEY= (keep 0600)
   infra/aws/scripts/populate_d2_secrets.sh --dry-run   # expect litellm: 1 key, front: 31 required (+ optionals if set)
   infra/aws/scripts/populate_d2_secrets.sh             # put-secret-value x6 (litellm + re-populated front)
   ```

3. **Stage B — the litellm surface + LIVE VERIFY.** Fresh plan (stage A
   wrote state):
   ```bash
   ./tf.sh plan -out=d5-b.tfplan \
     -target='aws_cloudwatch_log_group.d2["litellm"]' \
     -target=aws_iam_role.d2_litellm_task \
     -target=aws_iam_role_policy.d2_litellm_task_bedrock \
     -target='aws_iam_role.d2_execution["litellm"]' \
     -target='aws_iam_role_policy.d2_execution["litellm"]' \
     -target=aws_ecs_task_definition.litellm \
     -target=aws_ecs_service.litellm \
     -target='aws_service_discovery_service.d2["litellm"]' \
     -target=aws_security_group.d2_app_task
   chmod 600 d5-b.tfplan        # review: the 9 adds + the SG in-place rule, then:
   ./tf.sh apply d5-b.tfplan && rm d5-b.tfplan
   ./scripts/deploy_gate.sh wait litellm
   ```
   **Verify (SSM bastion in a private/public subnet — the C1 §"SSM bastion"
   pattern; private DNS resolves in-VPC only):**
   ```bash
   # on the bastion:
   getent hosts litellm.prossima.internal        # resolves to the task ENI IP
   curl -s http://litellm.prossima.internal:4000/health/liveliness   # 200 "I'm alive!"
   # one real completion per family (key via header file - never argv):
   printf 'Authorization: Bearer %s\n' "$(cat /path/to/master.key)" > /tmp/h && chmod 600 /tmp/h
   for M in claude-sonnet-5 mistral-large-latest deepseek-chat; do
     curl -s --header @/tmp/h -H 'Content-Type: application/json' \
       http://litellm.prossima.internal:4000/v1/chat/completions \
       -d "{\"model\":\"$M\",\"messages\":[{\"role\":\"user\",\"content\":\"Say OK\"}],\"max_tokens\":8}"
   done; rm /tmp/h
   ```
   The Claude leg closes the long-owed **B2 Claude live smoke** (blocked
   since 2026-08-12 on Bedrock model access — if it returns an
   access-denied error, request model access in the Bedrock console and
   re-run; that is an operator-account action, not a config bug). If any
   leg denies with an **inference-profile ARN** in the message, add that
   ARN class to the litellm task-role policy (documented escape hatch) and
   re-roll. **Do not proceed to stage C on a failed leg.**

   **Stage-B ran 2026-09-01** (evidence on #17): DNS + health + real
   completions for **deepseek-chat, mistral-large-latest, deepseek-v3p2**
   all PASS; **claude-sonnet-5 denies with "not available for this
   account"** — the SAME error an admin-role direct invoke gets, i.e. the
   account-level Anthropic model-access grant (Bedrock console → Model
   access → request Claude; may route through AWS Sales per the error
   text). Until that grant lands, stage C stays BLOCKED per the rule above
   (with the preference on, Claude's litellm twin would win the sort and
   every Claude request would hit the unavailable model).

   **Gotcha discovered live (fixed in the task-role policy):** LiteLLM
   calls Converse with the model in the URL path, which authorizes against
   a five-segment model ARN — the policy now carries both shapes (see the
   `d2_litellm_task_bedrock` comment in ecs_app.tf). Signature of the
   failure it fixes: 403 "no identity-based policy allows
   bedrock:InvokeModel" through the proxy while the same model works under
   an admin role AND the denials never reach CloudTrail.

4. **Stage C — the front-family roll (D4-gated).** The apply changes front
   task defs (new secrets entry + env) — the migration gate precedes it,
   and front-migrate's OWN revision registers first (D4 two-stage rule):
   ```bash
   ./tf.sh plan -out=d5-c1.tfplan -target=aws_ecs_task_definition.front_migrate
   chmod 600 d5-c1.tfplan && ./tf.sh apply d5-c1.tfplan && rm d5-c1.tfplan
   # SAME SHELL, fresh assumed-role env for the gate (tf.sh exports creds
   # only to its children - re-assume explicitly):
   eval "$(aws sts assume-role --role-arn arn:aws:iam::372303522230:role/ProssimaWorkspacesAdminRole \
     --role-session-name prossima-d5-gate --query 'Credentials.[AccessKeyId,SecretAccessKey,SessionToken]' \
     --output text | awk '{printf "export AWS_ACCESS_KEY_ID=%s AWS_SECRET_ACCESS_KEY=%s AWS_SESSION_TOKEN=%s AWS_REGION=ap-southeast-2", $1, $2, $3}')"
   ./scripts/deploy_gate.sh pre-deploy
   ./tf.sh plan -out=d5-c2.tfplan \
     -target=aws_ecs_task_definition.front_api \
     -target=aws_ecs_task_definition.front_workers \
     -target=aws_ecs_service.front_api \
     -target=aws_ecs_service.front_workers
   chmod 600 d5-c2.tfplan && ./tf.sh apply d5-c2.tfplan && rm d5-c2.tfplan
   ./scripts/deploy_gate.sh wait front-api front-workers
   ./scripts/deploy_gate.sh post-deploy
   ```
   This roll is what puts the merged images (the 11 registrations) AND the
   env live together — after the verified proxy. The litellm service roll
   needed no gate (a NEW service; no EXISTING task def changed in stage B).

5. **DoD probes (#17):**
   - **`[MODELS_DEBUG]` count > 0** — the route (`/api/w/:wId/models`) logs
     it on every model-list load (opening any workspace in the app trips
     it); then:
     ```bash
     aws logs filter-log-events --log-group-name /aws/ecs/prossima-prod-front-api \
       --filter-pattern '"[MODELS_DEBUG]"' --start-time <epoch-ms> --region ap-southeast-2
     ```
   - **front-api reaches core-api by name** — live since D2 (`CORE_API`
     points at the Cloud Map name; front-api is healthy + serving on it).
     Fresh probe from the bastion: `getent hosts core-api.prossima.internal`
     + `curl -s http://core-api.prossima.internal:3001/ready` → 200.
   - **A real workflow from the app reaches Running in the Temporal UI** —
     workers have polled `temporal.prossima.internal` since #111; the C5
     smoke was CLI-only. Fresh evidence: SSM port-forward to the temporal
     UI (C5 §"Temporal UI") after triggering any app action that spawns a
     workflow (e.g. a connectors re-sync), or list executions for an
     app-shaped workflow id via the temporal CLI from the bastion. Record
     the outcome on #17 either way (operator-gated if no fresh session
     evidence exists).

### Rollback (read carefully — the rollback is NOT one switch)

Unsetting `PREFERRED_LLM_HOST` alone does NOT restore native-first for
Mistral Large (region match still wins the sort for its litellm twin). The
full rollback for a broken proxy: (1) `aws ecs update-service --cluster
prossima-prod-ecs --service prossima-prod-front-api --force-new-deployment`
after setting the env rollback (remove `PREFERRED_LLM_HOST`), AND (2) stop
the proxy task or de-register the endpoints (deploy a front image without
the registrations — `git revert` of the D5 code commit + rebuild). Keeping
the proxy RUNNING + registered + reachable is the steady state; the
incident shape was specifically registered-but-unreachable.

**Fallback asymmetry during a proxy outage (read before sizing the
response):** 10 of the 11 litellm-registered models have a non-litellm twin
the sort falls back to — every Claude id (anthropic host), deepseek-chat
(deepseek host), mistral-large (Europe mistral). **deepseek-v3p2 does
NOT** — it is registered only on the proxy, so while the proxy is
unreachable that one model is unavailable (errors on use); everything else
keeps serving natively. If deepseek-v3p2 must stay up through a proxy
outage, the only lever is de-registering it (or a front image where its
selection is disabled) — there is no native endpoint to fall back to.

## web-session sidecar (#203/#205): first deploy

The browser-session sidecar family (`prossima-prod-web-session`, Cloud Map
`web-session.prossima.internal:3010`, no public ingress — the front family
reaches it via `WEB_SESSION_BASE_URL` in `d2_front_common_env`). First
deploy is the litellm two-stage secrets shape PLUS an ordering constraint
litellm didn't have: build-aws only builds from `main`, and the GHA push
role only gets `uday/web-session` rights when this TF lands — so the
REGISTRY surface must exist before the merge (else the merge build 403s),
and the SERVICE only after the image exists (else the task cannot pull,
sits at zero running tasks, and the D7 no-running-task alarm pages mid-
deploy). Three stages, in order:

Plan inventory for a FRESH plan before any stage: the web-session adds
(secret shell, log group, execution role + policy, ECR repo + lifecycle,
task def, service, Cloud Map entry, no-running-task alarm) + the in-place
SG 3010 self-rule + the in-place GHA push-policy repo-list growth
(`aws_iam_role_policy.gha_build_push["build-aws.yml"]`) + front task-def
revisions (the `WEB_SESSION_BASE_URL` env; the value EQUALS the getter's
code default, so they are behavior-neutral) + front service ARN updates +
old-revision deregisters. Anything else = drift; stop and reconcile.

1. **Stage A — the secret SHELL only** (populate only `put-secret-value`s —
   it fails against a missing secret; a service whose secret has no version
   crash-loops at resolution, the D2 bootstrap lesson):
   ```bash
   ./tf.sh plan -out=ws-a.tfplan -target='aws_secretsmanager_secret.d2["web-session"]'
   chmod 600 ws-a.tfplan        # review: exactly 1 add, then:
   ./tf.sh apply ws-a.tfplan && rm ws-a.tfplan
   ```

2. **Stage B — the REGISTRY surface** (pre-merge; authorizes the merge's
   build-aws push):
   ```bash
   ./tf.sh plan -out=ws-b.tfplan \
     -target='aws_ecr_repository.main["uday/web-session"]' \
     -target='aws_ecr_lifecycle_policy.main["uday/web-session"]' \
     -target='aws_iam_role_policy.gha_build_push["build-aws.yml"]'
   chmod 600 ws-b.tfplan        # review: 2 adds + 1 in-place policy, then:
   ./tf.sh apply ws-b.tfplan && rm ws-b.tfplan
   ```

3. **Populate** (ONE key — the SAME Browserless source value as the front
   family's `UDAY_MANAGED_BROWSERLESS_API_KEY`; rotation stays single-point):
   ```bash
   cd <repo root>
   infra/aws/scripts/populate_d2_secrets.sh --dry-run   # expect: web-session: 1 key
   infra/aws/scripts/populate_d2_secrets.sh
   ```

4. **MERGE the PR** — build-aws builds + pushes `uday/web-session:latest`
   (watch the merge commit's Build & Push run; 9/9 components now).

5. **Stage C — the ECS surface** (fresh plan; the task can now pull the
   image). The front env revisions are deliberately NOT targeted: front
   picks the env up at its next roll (services pin task-def ARNs —
   targeting the front defs would roll front now for a behavior-neutral
   change):
   ```bash
   ./tf.sh plan -out=ws-c.tfplan \
     -target='aws_cloudwatch_log_group.d2["web-session"]' \
     -target='aws_iam_role.d2_execution["web-session"]' \
     -target='aws_iam_role_policy.d2_execution["web-session"]' \
     -target=aws_ecs_task_definition.web_session \
     -target=aws_ecs_service.web_session \
     -target='aws_service_discovery_service.d2["web-session"]' \
     -target=aws_security_group.d2_app_task \
     -target='aws_cloudwatch_metric_alarm.no_running_task["web-session"]'
   chmod 600 ws-c.tfplan        # review vs the inventory above, then:
   ./tf.sh apply ws-c.tfplan && rm ws-c.tfplan
   ./scripts/deploy_gate.sh wait web-session
   ```

6. **Verify in-VPC** (SSM bastion in the app-task SG, the D5 pattern):
   `getent hosts web-session.prossima.internal` resolves to the task ENI IP;
   `/healthz` → `{"status":"ok"}`; `/status` → `{"status":"ok",
   "browserless":{"ok":true,...}}`. The /status probe is #205's closing
   evidence — each call opens a REAL (metered) Browserless session, so run
   it once, don't loop it.

## Phase D6 — Region config: single-region ap-southeast-2 (#18)

The front family's tasks run with the honest AWS region
(`local.front_region = "ap-southeast-2"`); the **connectors family keeps
`local.app_region = "us-central1"`** — its `REGION` is a webhook-router
sharding key with its own union copy in the connectors workspace, and
flipping it needs the webhook-router read-path audit (D6 follow-up ticket).
The code tolerates BOTH values (the union keeps `us-central1`), so the
rollback is the one local + the same flow below.

The D6 code also ships the legacy-stamp alias (`isSameLogicalRegion`):
WorkOS metadata, session data, and the 24h-TTL `workspace-region:*` cache
carry pre-flip `us-central1` stamps that refer to THIS deployment — the
alias keeps login/auth-context working through the cache window without an
operational flush.

### Rolling D6 (the D4 flow verbatim, D5-stage-C shape)

```bash
# Stage 1 — register front-migrate's new revision FIRST (the gate runs it).
./tf.sh plan -out=d6-stage1.tfplan -target=aws_ecs_task_definition.front_migrate
./tf.sh apply d6-stage1.tfplan && rm d6-stage1.tfplan

# Gate (SAME SHELL, fresh assumed-role env — see the D5 runbook's assume
# snippet): must pass 3/3.
./scripts/deploy_gate.sh pre-deploy

# Stage 2 — the front defs + services (the env lands on running services).
./tf.sh plan -out=d6-stage2.tfplan \
  -target=aws_ecs_task_definition.front_api \
  -target=aws_ecs_task_definition.front_workers \
  -target=aws_ecs_service.front_api \
  -target=aws_ecs_service.front_workers
./tf.sh apply d6-stage2.tfplan && rm d6-stage2.tfplan

./scripts/deploy_gate.sh wait front-api front-workers
./scripts/deploy_gate.sh post-deploy
```

PREREQUISITE: merge + let `build-aws` rebuild the front images first — the
task defs pin `:latest`, so stage-2 tasks launch with whatever the tag
points at (the D6 code must be IN the image before the env flips).

Known nuance in the window this ordering creates (new image, old env:
`REGION=us-central1`): the new `isMainRegion()` returns false under the
legacy value, so the poke coupons gate (its sole consumer) closes until
stage 2 lands the env — internal tool, cosmetic, minutes.

### Post-roll verification (the D6 DoD battery)

1. env-check boot lines clean on `REGION` (the probe now asserts the union).
2. `[MODELS_DEBUG]` count > 0 in front-api logs (opening any workspace
   trips it) — the model catalog under the new region value.
3. A REAL chat message completes (`inferenceProvider: litellm`,
   deepseek-chat) — the endpoint-routing invariant proven in production.
4. An EXISTING user logs in and the app loads (auth-context 200) — the
   alias-guard proof through the stale-cache window.

### Rollback

Revert `local.front_region` to `"us-central1"` and rerun the same two-stage
flow (no code rollback needed — the union keeps both values).


## Phase D7 — Alarms & paging (`alarms.tf`, #155/#19)

The 2026-09-01 outage (root-cause chain on #17) was invisible to every
existing check: temporal showed ACTIVE 1/1 while DB-dead, front-workers
OOM-looped with no alarm, and the rotation Lambda failed silently. D7 makes
each of those legs page the `prossima-prod-alerts` SNS topic.

**The topic and your inbox.** Subscriptions come from
`alerts_email_endpoints` in tfvars — add address(es) there and apply. Each
address receives ONE AWS confirmation email that must be clicked before
pages flow (the apply-time verification asserts every subscription reaches
`Confirmed` — a pending subscription silently swallows pages).

### The alarm table (name → what it means → what to do)

| Alarm | Meaning / fires when | Recovery path |
| --- | --- | --- |
| `<svc>-no-running-task` (×10 services) | The service has zero running tasks (3 of 5 one-minute `LiveTaskCount` samples < 1; missing data breaches). | `describe-services` + the service's stopped-task reasons; if a deploy was mid-roll, `./scripts/deploy_gate.sh wait <svc>`. |
| `rotation-lambda-errors` | The temporal rotation Lambda errored (≥1 in an hour). This protection being dead is what turned a routine rotation into the outage. | Logs at `/aws/lambda/prossima-prod-temporal-rotation-redeploy`; manual force-roll per C5 "Password rotation & recovery". |
| `front-api-tg-unhealthy` | front-api process down/draining (the TG probes the SHALLOW `/api/healthz/ready` by design). | `describe-target-health`, front-api logs, stopped-task reasons. |
| `connectors-tg-unhealthy` | The DB-dependent `/ready` is failing — usually the app Postgres. | Probe a connectors task `:3002/ready` in-VPC (503 body names the dependency); then the app DB. |
| `front-api-target-5xx` | ≥10 target 5xx / 5 min for 15 min (above the constant `/api/app-status` 500 noise). | front-api logs + ALB access logs; mentally exclude `/api/app-status`. |
| `connectors-target-5xx` | ≥2 / 5 min twice (baseline zero). | connectors logs; webhook retries stack while it is down. |
| `front-workers-memory-high` | ≥85% of the 4096 MB task for 15 min — the pre-OOM warning (the incident peaked at 99.49%). The NODE_OPTIONS heap cap is 3072 of the 4096 MB, so >85% means native/stack/buffers are eating the remainder (V8 alone OOMs nearer the cap) — the pre-OOM signature. | Check what the workers churn on — **check temporal first** (the incident playbook); an essential-exit page after this is the OOM landing. |
| `canary-lambda-errors` | The canary itself cannot run (≥3 errors/hour) — monitoring-of-monitoring. | `/aws/lambda/prossima-prod-temporal-canary` logs. |
| *EventBridge page* (not an alarm) | ANY essential-container exit in the 9 services — pages within seconds, i.e. within one ~4-min OOM loop. Deploys (`UserInitiated`) and migration gate tasks (`family:*` groups) are excluded by construction. | The email carries service, task ARN, stoppedReason, container exit code + reason. Workers OOM → check temporal first. |
| *Budgets page* (not an alarm; #313) | GROSS monthly spend ACTUAL or FORECASTED > $1,200 (credits/refunds EXCLUDED from tracked spend — the org's promo credits mask ~100% of net, so gross is the only honest signal). | Run the measurement seam (`.scratch/aws-cost/ce_audit.py`), diff by service in Cost Explorer, kill whatever line grew. TF-managed in `budget.tf`. |

### The temporal canary (the incident-class detector)

EventBridge `rate(5 minutes)` → Lambda `prossima-prod-temporal-canary`
(in the VPC, own SG) → `GET http://temporal.prossima.internal:7243/api/v1/
namespaces/default`. That endpoint is temporal 1.25.2's DescribeNamespace —
a DIRECT, uncached SQL read (the liveness checks prove nothing: there is no
HTTP `/health` in 1.25.2 and the gRPC health protocol is process-up only).
It fails exactly when temporal's DB auth/persistence is broken while the
task stays RUNNING — the 2026-09-01 class. On failure-transition it pages
(force-roll temporal per C5; a replacement re-resolves `POSTGRES_PWD`);
on recovery-transition it sends one RECOVERY note; sustained failure stays
quiet (state in `/prossima-prod/alarms/temporal-canary-state`).

### Applying D7 (operator)

No task definitions change — the D4 migration gate is NOT triggered. The
temporal task SG gains one in-place ingress rule (7243 from the canary SG).

**Plan inventory to expect (verified 2026-09-02, the branch tip): 29 to
add / 1 to change / 0 to destroy.** The adds: the SNS topic + its policy;
16 metric alarms (9 × no-running-task, rotation-lambda-errors, 2 ×
TG-unhealthy, 2 × TG-5xx, front-workers-memory-high, canary-lambda-errors);
the essential-exit EventBridge rule + target; the canary set (log group,
SSM state parameter, role + policy, SG, Lambda, rule + target +
permission). The 1 change: `aws_security_group.temporal_task` in-place
(the 7243 rule). ZERO replacements, zero destroys, no ECS task-def or
service entries — anything else in the plan is drift: stop and reconcile.

1. Fill `alerts_email_endpoints` in tfvars, then plan to a SAVED PLAN and
   apply that file — the saved plan is the scoping mechanism (it applies
   exactly what was reviewed, nothing a concurrent edit could add):
   ```bash
   ./tf.sh plan -out=d7.tfplan
   chmod 600 d7.tfplan   # diff against the inventory above, then:
   ./tf.sh apply d7.tfplan && rm d7.tfplan
   ```
2. Click the SNS confirmation email(s); verify every subscription is
   `Confirmed`, not `PendingConfirmation`.
3. **Trip one alarm** and read the email (an alarm that has never fired is
   not an alarm):
   ```bash
   aws cloudwatch set-alarm-state \
     --alarm-name prossima-prod-rotation-lambda-errors \
     --state-value ALARM --state-reason "d7 apply-time trip test"
   # email arrives; then return it:
   aws cloudwatch set-alarm-state \
     --alarm-name prossima-prod-rotation-lambda-errors \
     --state-value OK --state-reason "trip test done"
   ```
4. Canary smoke (harmless, no page on a healthy probe):
   ```bash
   aws lambda invoke --function-name prossima-prod-temporal-canary \
     --payload '{}' --cli-binary-format raw-in-base64-out /dev/stdout
   # expect {"state":"healthy","transitioned":false,...}
   ```

### Honest limits (read once)

- The 7-day 5xx baseline on front-api is the constant `/api/app-status`
  500 (STATUS_PAGE_API_TOKEN, tracked separately) — 223/7d, bursts to
  21/hour. The 10/5-min threshold is >20x that burst rate, but at beta
  traffic a pure DB outage may not reach it on front-api: the DB-down page
  is the connectors TG alarm (substantive `/ready`), not a 5xx count.
- `LiveTaskCount`/`MemoryUtilization` exist WITHOUT Container Insights in
  this account (verified live); if the ECS metrics ever vanish, the memory
  and task-count alarms go INSUFFICIENT_DATA (notBreaching) — the
  essential-exit EventBridge page still covers actual task deaths.
- The canary checks TEMPORAL only. A deep per-service readiness mesh is
  #134 territory (probe metrics/dashboards), explicitly out of scope.
- The essential-exit email renders the event's `containers[0]` exit code and
  reason: ECS does not guarantee the exited container is first in that array,
  and EventBridge input transformers cannot filter arrays. The PAGE itself is
  unaffected (the rule matches on `stopCode`); if a field renders empty or
  wrong, `aws ecs describe-tasks` on the task ARN is the ground truth.
- Deferred follow-up (filed locally in `.scratch/d7-alarms/issues/06`): a
  DEEP ECS healthCheck on the temporal container (`wget` the same
  DescribeNamespace from inside) — kill/replace semantics would SELF-HEAL
  the stale-password class; needs the D4 gate flow, its own ticket.

### Verification battery (offline, run per ticket)

`terraform fmt -check -recursive` + `terraform validate` (from
`infra/aws/`); `bash -n` on shell scripts; `python3 -m py_compile` on the
Lambda; `bash infra/aws/scripts/test_temporal_canary.sh` (9 scenarios,
PATH/sys.path-stubbed, no AWS); the EventBridge pattern proven with
`aws events test-event-pattern` against the incident's exact stop strings;
and a real `./tf.sh plan` whose delta is EXACTLY the D7 surface.

## Phase D8 — Datadog logs (+APM) on every service (`ecs_app.tf`)

> **SUPERSEDED (2026-11-03, #386/#387):** the Datadog integration is being
> REMOVED — the app families' FireLens wiring is already reverted to plain
> awslogs (8 of 10 families rolled live; the front pair follows with the
> Razorpay apply window), and #389 destroys the remaining agent stack.
> This section is kept as the historical record of what D8 was; the
> runbook rows below no longer describe the live fleet. The replacement
> description lands with the removal's docs ticket (#393).

Every D2-family service ships its container stdout/stderr to Datadog via
FireLens, generalizing the temporal pattern (PR #84) — see the `(4b)` locals
in `ecs_app.tf`:

- The **app container** logs with driver `awsfirelens`; options carry
  `Name = "datadog"` (the literal key `Name` is REQUIRED by FireLens config
  generation — a lowercase `name` fails every task launch with "missing
  output key Name", the 2026-09-04 connectors crash-loop) and
  `apikey = "$${DD_API_KEY}"`, resolved by fluent-bit from the ROUTER's env.
- The **log_router** (`aws-for-fluent-bit:stable`) owns the
  `firelensConfiguration`; its own logs go to the family's EXISTING
  CloudWatch group under a `firelens/` stream prefix (reusing the group the
  execution role already owns = zero IAM changes for logging; the
  console-default `/ecs/ecs-aws-firelens-sidecar-container` NAME would
  have needed new grants). That name is NOT unused — temporal's own router
  writes there (PR #84 adopted the out-of-band group into Terraform as
  `aws_cloudwatch_log_group.temporal_firelens`); do not delete it.
- The **datadog-agent** sidecar rides front-api, front-workers, connectors,
  connectors-workers (APM + live process metrics; `essential = false` —
  monitoring must never take a service down). core/oauth/tika/litellm are
  logs-only.
- The **front pair** also activates dd-trace: `DD_API_KEY` (from the shared
  datadog secret) + `DD_ENV`/`DD_SERVICE`. The D4-hardened lazy tracer loads
  only when the key is present; removing the `datadog_tracer_secret` concat
  from the two front task defs disables it again.
- The key lives in `prossima-prod-secret-datadog` (never in task-def text);
  the migrate/diag/bootstrap families deliberately carry NOTHING of this.

**Where logs live now:** app stdout → Datadog ONLY (temporal precedent);
the router's own diagnostics → CloudWatch `firelens/log_router/<task>` in
each family group; the agent's → `datadog-agent/<task>`. The app's old CW
streams stop growing but remain readable (30-day retention).

### Key rotation (operator)

One source value feeds BOTH datadog secrets (temporal's and the shared one):

```bash
# 1. Rotate in the Datadog UI (Organization Settings → API Keys → New).
# 2. Put the new key in the operator file, then repopulate:
#    DD_API_KEY=<new> >> .env.aws-prod-d2.local   (edit, keep one entry)
./scripts/populate_d2_secrets.sh          # updates temporal-datadog + datadog
# 3. Re-roll every datadog-carrying service (9 incl. temporal). NOTE:
#    deploy_gate.sh roll does NOT know temporal (not in its KNOWN_SERVICES)
#    - roll that one with the raw command:
for s in tika litellm oauth core connectors-workers connectors \
         front-api front-workers; do
  ./scripts/deploy_gate.sh roll "$s"
done
aws ecs update-service --cluster prossima-prod-ecs --service prossima-prod-temporal \
  --force-new-deployment
```

Until step 3 runs, live tasks keep the OLD key (ECS resolves at start);
a rejected key shows up as fluent-bit `[error]` retry lines in the
`firelens/` CW streams, not as task failures.

### Staged rollout / rollback (the 2026-09-04 flow)

Apply task defs targeted (`aws_secretsmanager_secret.d2` +
`aws_iam_role_policy.d2_execution` + the 8 `aws_ecs_task_definition`s — NOT
the services), then roll one family at a time with
`aws ecs update-service --task-definition <family>:<new-revision>` +
`aws ecs wait services-stable`, lowest-risk first (tika → litellm → oauth →
core → connectors-workers → connectors → front-api → front-workers).
Between rolls, check the service events for placement errors and the new
`firelens/log_router/...` CW stream for fluent-bit `[error]` lines.
Rollback for any family = point the service back at its previous revision
(one `update-service` — the old task keeps serving throughout every roll).

## Browserless — browser-based browsing for the `webbrowser` tool (#182)

> **STATUS: ENABLED IN PRODUCTION (2026-09-12).** The sequence below was
> executed end-to-end: token validated against the smart-scrape contract
> first (example.com → 200), secret populated (new version cf304fc2),
> targeted 5-resource apply, gated roll (front-api :20 / front-workers :19
> carry the secret ref). Browserless is the DEFAULT browse provider.
> `BROWSERLESS_ATTEMPT_TIMEOUT_MS=90000` (PR #197): the ireps.gov.in
> SCREENSHOT render measures ~31.7s — the 30s code default 408'd it; the
> abort budget is 4x this value.

The assistant's `webbrowser` tool (internal MCP server `web_search_&_browse`)
gained a fourth browse provider, **browserless** (`/smart-scrape` REST API).
Unlike the static scrapers (firecrawl/spider/exa), browserless renders pages
in a real headless browser — the capability needed for JavaScript-gated
sites (the ireps.gov.in class: JS-built POST navigation, anti-bot walls).
The API key rides the front family's secret as
`UDAY_MANAGED_BROWSERLESS_API_KEY`; **when present, browserless becomes the
DEFAULT browse provider** — one key enables the capability fleet-wide.

### Enabling (order matters)

1. Sign up at <https://browserless.io> and copy the API token from
   <https://browserless.io/account/>. Free tier: 2 concurrent browsers,
   1,000 units/mo (1 unit ≈ 30s browser time); smart-scrape's default
   residential proxy meters 6 units/MB. Paid ladder: $25 (20k units) /
   $140 / $350 per month.
2. Add the token to `.env.aws-prod-d2.local`
   (`UDAY_MANAGED_BROWSERLESS_API_KEY=...`) and run
   `infra/aws/scripts/populate_d2_secrets.sh --dry-run` to confirm the
   front payload picks it up, then run it for real.
3. Apply via the **targeted** saved-plan flow (an untargeted apply also
   rolls whatever pending drift main carries — e.g. the qdrant AMI class
   at the time of writing):

   ```sh
   ./tf.sh plan -out=browserless.tfplan \
     -target='aws_ecs_task_definition.front_api' \
     -target='aws_ecs_task_definition.front_workers' \
     -target='aws_ecs_task_definition.front_migrate' \
     -target='aws_ecs_service.front_api' \
     -target='aws_ecs_service.front_workers'
   ./tf.sh apply browserless.tfplan
   ```

   Task defs AND services both: services pin task-def ARNs — targeting
   task defs alone never activates the new revision (D2 runbook rule).
4. Roll the front family (`front-api` + `front-workers`) per the D2
   staged-roll runbook and verify.

**Do not apply step 3 before step 2.** An absent value fails the task at
secret resolution (the loud bootstrap gate, by design), and a stand-in
value is worse: it flips every browse to browserless, which then 401s
per-URL. The REAL token must be in the secret before the binding goes
live. The binding rides `d2_front_common_secrets`, so **three** task defs
are gated on the populated key — `front-api`, `front-workers`, and
`front-migrate` (a migration task started pre-population fails at secret
resolution too).

### Operating

- Emergency off: poke → kill switches → **Browserless**
  (`global_disable_browserless`) — browsing falls back to the historical
  firecrawl default (or spider under `global_disable_firecrawl`).
- Per-workspace pin: workspace metadata `webBrowseProvider` (poke plugin)
  still wins over the default for workspaces that want firecrawl/exa/spider.
- Endpoint override: `BROWSERLESS_BASE_URL` (plain task-def env, unset by
  default — the code defaults to `https://production-sfo.browserless.io`).
  Add a `d2_front_common_env` entry only when pointing elsewhere (e.g. a
  future self-hosted instance or different region). The per-attempt scrape
  timeout is likewise configurable via `BROWSERLESS_ATTEMPT_TIMEOUT_MS`
  (default 30000; the abort budget is 4x that, covering smart-scrape's
  strategy chain).
- Costs are per smart-scrape call; multi-URL browses (the tool accepts up
  to 16 URLs) multiply them. The free tier's 2-concurrent cap queues
  excess requests rather than erroring — sanity-check a multi-URL browse
  after enabling.
- Known limitation: smart-scrape returns a single screenshot; the tool's
  `fullPage` screenshot mode is treated as a plain screenshot (no
  full-page capture via browserless).
- Post-deploy probe (#186): ask an agent to browse
   `https://ireps.gov.in/` and a deep page such as
   `/eps/admin/AnnonumousAction.do?param=first&listType=liveAuction`;
   workers logs should show `[Browserless] Scraped URL` with the strategy
   that won. CAPTCHA+OTP-gated pages remain unreadable by design — that
   requires an authenticated-session capability (future work), never a
   scraper.
