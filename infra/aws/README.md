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
├── rds.tf            # Phase C1: prod RDS fresh-create (primary + replica + force_ssl)
├── elasticache.tf    # Phase C2: two Multi-AZ Redis replication groups (REDIS_URI + REDIS_CACHE_URI)
├── s3.tf             # Phase C6: 9 app S3 buckets (versioned, SSE-KMS+bucket keys, TLS-only) + front task policy
├── opensearch.tf     # Phase C3: OpenSearch domain (FGAC master user, CMK, VPC-only, Multi-AZ)
├── outputs.tf        # exported ids (vpc, subnets, kms, rds endpoints, etc.)
├── terraform.tfvars  # per-env values (gitignored in prod; committed here for v1)
└── scripts/          # operator helpers (init-app-databases.sql — create the 5 app DBs + role post-apply)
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
FRONT_DATABASE_URI="postgresql://prossima_app:${PW}@localhost:15432/dust_front" \
  npm -w front run migration:apply
CONNECTORS_DATABASE_URI="postgresql://prossima_app:${PW}@localhost:15432/dust_connectors" \
  npm -w connectors run migration:apply
CORE_DATABASE_URI="postgresql://prossima_app:${PW}@localhost:15432/dust_api" \
OAUTH_DATABASE_URI="postgresql://prossima_app:${PW}@localhost:15432/dust_oauth" \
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

| Purpose | Env var | Front access |
|---|---|---|
| uploads | `DUST_UPLOAD_BUCKET` | CRUD |
| private-uploads | `DUST_PRIVATE_UPLOADS_BUCKET` | CRUD |
| upsert-queue | `DUST_UPSERT_QUEUE_BUCKET` | CRUD |
| data-sources | `DUST_DATA_SOURCES_BUCKET` | CRUD |
| webhook-requests | `DUST_WEBHOOK_REQUESTS_BUCKET` | CRUD |
| llm-traces | `DUST_LLM_TRACES_BUCKET` | CRUD |
| poke-user-config | `DUST_POKE_USER_CONFIG_BUCKET` | CRUD |
| tables | `DUST_TABLES_BUCKET` | CRUD |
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

Then set the 8 `DUST_*_BUCKET` env vars from `app_bucket_names` (paired with
`app_bucket_env_vars` for the names), flip `STORAGE_BACKEND=s3`, and run the
multi-bucket smoke (`DUST_TEST_STORAGE_BUCKETS=...`, the #49 matrix) — the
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
accepted AWS "avoid t3.small in production" trade-off, the N−1 capacity
property, and upgrade triggers — is recorded on
[issue #9](https://github.com/prossima-ai/Beta-App-ProssimaAI/issues/9),
2026-08-16),
20 GB gp3/node, **foundation CMK at rest**, node-to-node TLS, HTTPS enforced
(TLS 1.2 minimum), private subnets, SG 443 from `vpc_cidr` (D2 tightens to
the ECS task SG).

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
umask 177 && printf 'TF_VAR_opensearch_master_password=%s\nELASTICSEARCH_USERNAME=prossima_master\nELASTICSEARCH_PASSWORD=%s\n' "$PW" "$PW" \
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
# (2) Port-forward local 9443 -> domain 443. Run in its own shell; stays open.
#     9443 to avoid clashing with the C1 (15432) / C2 (16379/16380) tunnels.
aws ssm start-session --target "$BASTION_ID" \
  --document-name AWS-StartPortForwardingSessionToRemoteHost \
  --parameters '{"host":["<opensearch_endpoint minus https://>"],"portNumber":["443"],"localPortNumber":["9443"]}'

# (3) Route the domain hostname to the tunnel (sudo; removed again in the
#     cleanup step at the end).
ENDPOINT_HOST=<opensearch_endpoint minus https://>
echo "127.0.0.1 $ENDPOINT_HOST" | sudo tee -a /etc/hosts
```

With basic auth, through the tunnel (note the `:9443` port everywhere):

```bash
curl -su prossima_master:"$ELASTICSEARCH_PASSWORD" \
  "https://$ENDPOINT_HOST:9443/_cat/plugins" | grep analysis-icu   # bundled — DoD
curl -su prossima_master:"$ELASTICSEARCH_PASSWORD" \
  "https://$ENDPOINT_HOST:9443/_cluster/health"                    # green
# no/incorrect password -> 401 (auth verified); then re-plan -> "No changes"
```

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
cd front
REGION=ap-southeast-2 \
ELASTICSEARCH_URL="https://$ENDPOINT_HOST:9443" \
ELASTICSEARCH_USERNAME=prossima_master ELASTICSEARCH_PASSWORD="$ELASTICSEARCH_PASSWORD" \
  npx tsx scripts/create_elasticsearch_index.ts --index-name agent_message_analytics --index-version 2
REGION=ap-southeast-2 \
ELASTICSEARCH_URL="https://$ENDPOINT_HOST:9443" \
ELASTICSEARCH_USERNAME=prossima_master ELASTICSEARCH_PASSWORD="$ELASTICSEARCH_PASSWORD" \
  npx tsx scripts/create_elasticsearch_index.ts --index-name user_search --index-version 1
REGION=ap-southeast-2 \
ELASTICSEARCH_URL="https://$ENDPOINT_HOST:9443" \
ELASTICSEARCH_USERNAME=prossima_master ELASTICSEARCH_PASSWORD="$ELASTICSEARCH_PASSWORD" \
  npx tsx scripts/create_elasticsearch_index.ts --index-name agent_document_outputs --index-version 1

# DoD "search works": an explicit search round-trip through the domain
curl -su prossima_master:"$ELASTICSEARCH_PASSWORD" \
  "https://$ENDPOINT_HOST:9443/front.user_search/_search" \
  -H 'Content-Type: application/json' \
  -d '{"query":{"match":{"full_name":"smoke"}},"size":1}'   # 200 + hits.total (0 is fine)

# Cleanup: drop the hosts entry (and terminate the bastion if you launched one).
sudo sed -i "/ $ENDPOINT_HOST\$/d" /etc/hosts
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
