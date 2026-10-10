# Prossima AWS foundation — Phase B (WS-0) inputs.
# Values verified 2026-08-11 against the live account.
#
# Run Terraform as the assumed role
# arn:aws:iam::372303522230:role/ProssimaWorkspacesAdminRole (AdministratorAccess)
# in the AWS Organizations management account 372303522230 (org o-tq9ny6o1b8).
# Use ./tf-apply.sh (or --profile prossima-tf) to assume the role per session.

# ---------------------------------------------------------------------------
# AWS Organizations (required — organization trail, no defaults)
# ---------------------------------------------------------------------------
organization_id                    = "o-tq9ny6o1b8"
organization_management_account_id = "372303522230"

# ---------------------------------------------------------------------------
# GitHub OIDC build role (B3) — repo prossima-ai/Beta-App-ProssimaAI
# Captured via: gh api repos/prossima-ai/Beta-App-ProssimaAI --jq '{owner:.owner.id, repo:.id}'
# ---------------------------------------------------------------------------
github_owner_id = "218339806"
github_repo_id  = "1318210564"

# ---------------------------------------------------------------------------
# Tunables — validated defaults for the first apply.
# ---------------------------------------------------------------------------
# NAT gateways ON (flipped 2026-08-16 with C4, operator-approved): the private
# subnets must reach docker.io for the Qdrant image pull + AL2023 dnf + SSM,
# and Phase D needs outbound HTTPS to SaaS APIs (connectors) and Bedrock
# regardless — there is no VPC-endpoint path for those. ~$96/mo (3 gateways)
# + $0.045/GB. This is the flip the first-apply comment anticipated: C1/C2/C6
# are applied to the real prod account.

# ---------------------------------------------------------------------------
# Single-AZ + shorter backup window (#272, Oct 2026 cost program): both
# instances drop Multi-AZ (~$115/mo combined — the standby duplicates the
# instance bill). CONSEQUENCES (operator-approved with re-hydration
# triggers): DB failure recovery becomes a restore drill (~30-60 min RTO)
# instead of ~60s failover; primary PITR window shrinks 30d -> 7d (bad
# data changes must be caught within a week). Flip BOTH back BEFORE first
# paying client onboards / sustained DB CPU >40% (see spec #312).
# ---------------------------------------------------------------------------
db_multi_az              = false
temporal_db_multi_az     = false
db_backup_retention_days = 7

enable_nat_gateway = true

# NAT gateways 3 → 1 (#271, Oct 2026 cost program): saves ~$73/mo (two
# gateways' hours + two EIPs; full arithmetic in the nat_gateway_count
# variable description). Every private subnet routes to nat[0]; subnets in
# other AZs reach it via ~$0.01/GB cross-AZ transfer — the accepted trade
# at pre-scale bytes. Re-hydrate to 3 with the HA triggers (paying
# clients / sustained load).
# STAGING (when changing the count): apply the routes-converge config with
# the count unchanged FIRST, then lower it — never both in one apply.
nat_gateway_count = 1

# ---------------------------------------------------------------------------
# Phase C1 — Production RDS (Path A, fresh-create)
# ---------------------------------------------------------------------------
# db_engine_version is a REQUIRED variable (no default), so it must be set here
# for `./tf.sh plan` (which runs with -input=false and cannot prompt). Pin a
# PostgreSQL 16.x minor (the parameter-group family is postgres16). 16.14 is
# what the throwaway/test instance runs (so the app + migrations were validated
# against it). Confirm or pick a newer minor with:
#   aws rds describe-db-engine-versions --engine postgres \
#     --query 'DBEngineVersions[].DBEngineVersion' --output text | tr '\t' '\n' | grep '^16'
db_engine_version = "16.14"

# Read replica OFF for v1 (2026-08-15): AWS does not support creating a PG read
# replica from a source with manage_master_user_password=true (CreateDBInstanceReadReplica
# → InvalidParameterValue, hit live during the C1 apply). The primary is Multi-AZ
# (HA covered); the 4 *_READ_REPLICA_URI env vars keep aliasing the primary until
# the replica lands. To add it later: switch the master password to a
# Terraform-managed Secrets Manager secret (random_password + password_wo), then
# flip this to true. Tracked on issue #7.
db_create_read_replica = false

# ---------------------------------------------------------------------------
# Phase C6 — app S3 buckets
# ---------------------------------------------------------------------------
# Noncurrent-version expiry bounds the unbounded growth of required
# versioning on the write-heavy buckets (llm-traces, webhook-requests,
# upsert-queue); current objects are never expired (app-managed). Multipart
# abort cleans up failed large uploads. Operator decision 2026-08-15 (#64).
app_s3_noncurrent_version_retention_days = 30
app_s3_multipart_abort_days              = 7

# ---------------------------------------------------------------------------
# Phase C3 — OpenSearch Service domain
# ---------------------------------------------------------------------------
# Newest 2.x in ap-southeast-2 (list-versions, checked live 2026-08-16). The
# 2.x line matches the client swap (PR #67, opensearch-js 2.13). 3.x exists
# in-region; moving later = a reviewed engine+client pair bump.
opensearch_engine_version = "OpenSearch_2.19"

# t3.small.search x2 zone-aware — sizing/capacity/availability decision
# (incl. upgrade triggers) recorded on issue #9 (2026-08-16); 20GB gp3
# per node (resize up in place). opensearch_master_password is REQUIRED and
# sensitive — TF_VAR only, see .env.aws-prod-opensearch.local (README C3).
opensearch_instance_type  = "t3.small.search"
opensearch_instance_count = 2
opensearch_ebs_size_gb    = 20

# Pinned (not left on the variables.tf default) so the README C3 pre-apply
# generator can extract it portably and an override is a visible, reviewed
# tfvars diff rather than a silent default flip.
opensearch_master_username = "prossima_master"

# ---------------------------------------------------------------------------
# Phase C4 — Qdrant on EC2
# ---------------------------------------------------------------------------
# Image pinned by exact tag (docker-compose parity; validated against the
# ^vX.Y.Z$ regex in variables.tf — no floating tags). Version bumps are a
# reviewed tfvars change + apply; the nodes are replaced with pinned IPs and
# the retained data volumes, so the cluster re-forms from disk.
qdrant_image = "qdrant/qdrant:v1.18.3"

# t4g.medium (Graviton, 4GB) x 2 per operator decision 2026-08-16; 50GB gp3
# per node; 30d daily snapshot retention (mirrors the C1 backup posture).
# Termination protection stays ON (break-glass = flip here + the tf edits,
# README "Teardown").
qdrant_instance_type         = "t4g.medium"
qdrant_storage_gb            = 50
qdrant_backup_retention_days = 30
qdrant_deletion_protection   = true

# ---------------------------------------------------------------------------
# Phase C5 - Self-hosted Temporal on ECS
# ---------------------------------------------------------------------------
# PG pin mirrors the app RDS (db_engine_version above); bump both together,
# reviewed. RDS creates the single `temporal` database at provision (db_name
# in temporal.tf); auto-setup only applies the schema at boot - no manual SQL
# step. Visibility: SQL on temporal_visibility since #274 (the bootstrap
# task creates that DB + schema; the OpenSearch domain is retired).
temporal_db_engine_version = "16.14"
temporal_db_engine_major   = "16"

# Exact-tag pinned (multi-arch verified 2026-08-18); bumps are a reviewed
# tfvars change + apply (the service redeploys the task definition).
# Long-running service = plain server (no bootstrap entrypoint - the
# auto-setup curl/auth trap, see temporal.tf); one-off bootstrap task uses
# temporal_bootstrap_image (auto-setup) with the sed-patched entrypoint.
temporal_image = "temporalio/server:1.25.2"

# ---------------------------------------------------------------------------
# Phase D7 — alarms & paging (alarms.tf, #155/#19)
# ---------------------------------------------------------------------------
# Email recipients of the alerts topic. EMPTY in the repo: the operator fills
# it at apply time (README D7). Each address gets one AWS confirmation email
# to click - until then its subscription stays pending and swallows pages.
alerts_email_endpoints = ["avanish.upadhyay@prossimatech.com"]

# ---------------------------------------------------------------------------
# Phase D1 — public ALB
# ---------------------------------------------------------------------------
# Deletion protection ON (the Hostinger `app` CNAME targets the ALB DNS
# name — a destroy+recreate would orphan that record); access logs kept 90d
# (operational-forensics window; CloudTrail remains the audit trail).
# No secrets in D1 — the ACM cert is already ISSUED live.
alb_deletion_protection       = true
alb_access_log_retention_days = 90

# ---------------------------------------------------------------------------
# Phase D2 — app services on ECS (ecs_app.tf)
# ---------------------------------------------------------------------------
# TEMPORAL_ADDRESS = the live C5 temporal task ENI private IP (REQUIRED,
# validated - placeholders fail the plan). REFRESH after any temporal
# redeploy (the rotation Lambda force-deploys ~weekly) per README Phase D2.
# Fetch (then append :7233):
#   aws ecs describe-tasks --cluster prossima-prod-ecs \
#     --tasks $(aws ecs list-tasks --cluster prossima-prod-ecs \
#       --service-name prossima-prod-temporal --query 'taskArns[0]' --output text) \
#     --query 'tasks[0].attachments[0].details[?name==`privateIPv4Address`].value' --output text
# Set the fetched value here (validated: 0.0.0.0/placeholders fail the plan;
# the variable has NO default so an unset plan cannot succeed either).
