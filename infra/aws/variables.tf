# All inputs for the foundation. Defaults are the production v1 values;
# override per-env via terraform.tfvars or -var flags.

variable "project" {
  type        = string
  description = "Short project slug used as a name prefix for every resource."
  default     = "prossima"
}

variable "environment" {
  type        = string
  description = "Environment name (prod, staging, ...). Single-region prod for v1."
  default     = "prod"
}

variable "region" {
  type        = string
  description = "AWS region. ap-southeast-2 is the locked decision for v1 (see plan §Decisions)."
  default     = "ap-southeast-2"
}

variable "vpc_cidr" {
  type        = string
  description = "VPC CIDR. /16 leaves room for 3 AZs of pub/private subnets."
  default     = "10.42.0.0/16"
  validation {
    condition     = can(cidrhost(var.vpc_cidr, 0))
    error_message = "vpc_cidr must be a valid IPv4 CIDR (e.g. 10.42.0.0/16)."
  }
}

variable "az_count" {
  type        = number
  description = "Number of AZs to use. 3 gives Multi-AZ RDS/ElastiCache spread (Phase C)."
  default     = 3
  validation {
    condition     = contains([2, 3, 4], var.az_count)
    error_message = "az_count must be 2, 3, or 4."
  }
}

variable "enable_nat_gateway" {
  type        = bool
  description = <<EOF
Whether to provision NAT Gateways. Set false for `terraform plan`
in a scratch account where egress cost is unwanted; the private subnets then
rely on VPC endpoints only. Production v1 = true.
EOF
  default     = true
}

variable "nat_gateway_count" {
  type        = number
  description = <<EOF
How many NAT Gateways to run (#271, Oct 2026 cost program). SINGLE SOURCE
for the arithmetic: one gateway ~= $33/mo hours + ~$3.6/mo EIP +
$0.045/GB processed; 3 -> 1 saves ~$73/mo at pre-scale bytes. Every
private subnet's 0.0.0.0/0 route points at nat[0] — subnets in other AZs
reach it via cross-AZ transfer, which bills ~$0.01/GB (NOT free;
negligible for API chatter at current volume — the accepted trade). 3
buys per-AZ egress fault isolation; flip back to 3 alongside the HA
re-hydration triggers. STAGING: when reducing, apply in two steps —
first the routes-converge config with the count unchanged (all NATs
stay alive), then lower the count (destroys only idle NATs). Never both
in one apply: route updates and unrelated NAT destroys can interleave
and blackhole a subnet.
EOF
  default     = 3

  validation {
    condition     = var.nat_gateway_count >= 1 && var.nat_gateway_count <= var.az_count
    error_message = "nat_gateway_count must be between 1 and az_count (the subnet/AZ lists bound it)."
  }
}

variable "allowed_admin_cidr_blocks" {
  type        = list(string)
  description = "CIDR blocks allowed to reach any admin-facing SG (currently none are public; reserved for bastion/debug)."
  default     = []
}

variable "cloudtrail_s3_retention_days" {
  type        = number
  description = "CloudTrail S3 lifecycle retention in days (applied to both current and noncurrent object versions)."
  default     = 365
}

# ---------------------------------------------------------------------------
# AWS Organizations inputs (organization trail — B1)
# ---------------------------------------------------------------------------
# These are required (no default) so a plan cannot silently run against the
# wrong Org. The CloudTrail is an organization trail owned by the management
# account; Terraform MUST run in that account (or a CloudTrail delegated-admin
# account) or the apply will fail.

variable "organization_id" {
  type        = string
  description = <<EOF
AWS Organizations organization ID (e.g. o-xxxxxxxxxx). Required because the
CloudTrail is an organization trail: the bucket policy scopes PutObject by the
org-id prefix (.../AWSLogs/<org-id>/*) and by aws:SourceOrgID. Find it with
`aws organizations describe-organization --query Organization.Id`.
EOF
  validation {
    condition     = can(regex("^o-[a-z0-9]{4,32}$", var.organization_id))
    error_message = "organization_id must look like 'o-xxxxxxxxxx' (the AWS Organizations org ID)."
  }
}

variable "organization_management_account_id" {
  type        = string
  description = <<EOF
12-digit ID of the AWS Organizations management (or CloudTrail delegated-admin)
account that owns the organization trail. The bucket policy scopes delivery by
aws:SourceAccount = this ID. Terraform must run in this account.
EOF
  validation {
    condition     = can(regex("^[0-9]{12}$", var.organization_management_account_id))
    error_message = "organization_management_account_id must be a 12-digit AWS account ID."
  }
}

# ---------------------------------------------------------------------------
# GitHub OIDC inputs (build role — B3)
# ---------------------------------------------------------------------------
# github_owner_id / github_repo_id are required (no default) so a plan cannot
# silently trust the wrong repo; the OIDC subject uses the immutable-ID format
# (repo:<owner_id>@<repo_id>:ref:...). Find with:
#   gh api repos/prossima-ai/Beta-App-ProssimaAI --jq '{owner:.owner.id, repo:.id}'

variable "github_repo" {
  type        = string
  description = "GitHub repo in owner/name form allowed to assume the build OIDC role (B3/B4). Used for the job_workflow_ref claim path (names, not IDs)."
  default     = "prossima-ai/Beta-App-ProssimaAI"
}

variable "github_owner_id" {
  type        = string
  description = "Numeric, immutable GitHub org/user ID (used in the OIDC subject claim). Find via: gh api repos/prossima-ai/Beta-App-ProssimaAI --jq .owner.id"
}

variable "github_repo_id" {
  type        = string
  description = "Numeric, immutable GitHub repo ID (used in the OIDC subject claim). Find via: gh api repos/prossima-ai/Beta-App-ProssimaAI --jq .id"
}

# ---------------------------------------------------------------------------
# Phase C1 — Production RDS (fresh-create, Path A)
# ---------------------------------------------------------------------------
# These scope the fresh primary + read replica. Path A creates the instance (it
# does not restore from a snapshot), so engine version, allocated storage, and
# storage type ARE declared here.

variable "db_engine_version" {
  type        = string
  description = <<EOF
Postgres 16.x engine version for the primary (the parameter-group family is
postgres16). REQUIRED — no default, so a plan cannot silently pick a version;
the operator pins one explicitly. List what is available in the region with:
  aws rds describe-db-engine-versions --engine postgres \\
    --query 'DBEngineVersions[].DBEngineVersion' --output text | tr '\t' '\n' | grep '^16'
EOF
}

variable "db_instance_class" {
  type        = string
  description = "Instance class for the primary + replica. db.t4g.small for the greenfield window; bump to medium/large for prod traffic once front's 130 tables are loaded."
  default     = "db.t4g.small"
}

variable "db_allocated_storage_gb" {
  type        = number
  description = "Allocated storage (GB) on gp3 for the primary. The schema + the migration ledger are small; resize (modify, not recreate) post-apply if a larger volume is wanted."
  default     = 50
  validation {
    condition     = var.db_allocated_storage_gb >= 20 && var.db_allocated_storage_gb <= 65536
    error_message = "db_allocated_storage_gb must be 20–65536 GB (RDS gp3 limits)."
  }
}

variable "db_multi_az" {
  type        = bool
  description = "Multi-AZ for the primary (synchronous standby in a second AZ). Doubles primary cost; required for the prod HA target."
  default     = true
}

variable "db_backup_retention_days" {
  type        = number
  description = "Automated-backup retention in days (the PITR window). 30 is the plan target; >0 on the replica makes it promotable."
  default     = 30
  validation {
    condition     = var.db_backup_retention_days >= 0 && var.db_backup_retention_days <= 35
    error_message = "db_backup_retention_days must be 0–35 days (RDS limit)."
  }
}

variable "db_deletion_protection" {
  type        = bool
  description = <<EOF
RDS deletion protection on the PRIMARY. Defaults to TRUE — the prod instance
must never be destroyed once it holds real data (issue #7). For a greenfield
pre-traffic teardown, set this to false in tfvars AND flip
lifecycle.prevent_destroy to false in rds.tf (the break-glass code change) —
see README "Teardown".
EOF
  default     = true
}

variable "db_skip_final_snapshot" {
  type        = bool
  description = <<EOF
Skip the final snapshot on PRIMARY destroy. Defaults to FALSE so a final
snapshot is always captured on any destroy. (The read replica hardcodes
skip_final_snapshot = true — RDS requires it for replica deletion — and does
not read this variable.) For a greenfield teardown, set this to true in tfvars
alongside db_deletion_protection=false + the prevent_destroy break-glass.
EOF
  default     = false
}

variable "db_create_read_replica" {
  type        = bool
  description = <<EOF
Provision a read replica in a second AZ. true by default — the app's 4
*_READ_REPLICA_URI env vars (front runtime + production_checks + core backfill
tools) expect a reachable replica. Set false for a cheaper first apply; the
replica env vars then alias the primary until this is toggled back on.
EOF
  default     = true
}

# ---------------------------------------------------------------------------
# Phase C2 — ElastiCache Redis.
# ---------------------------------------------------------------------------

variable "redis_engine_version" {
  type        = string
  description = "Redis engine version. ap-southeast-2 tops out at 7.1 (describe-cache-engine-versions, checked 2026-08-15); parameter group family must match the major (default.redis7)."
  default     = "7.1"

  # parameter_group_name in elasticache.tf is hardcoded to the redis7 family;
  # a 6.x value here would silently mismatch it at apply time (#55).
  validation {
    condition     = can(regex("^7\\.[0-9]+$", var.redis_engine_version))
    error_message = "redis_engine_version must be 7.x (e.g. \"7.1\") — the parameter group family is hardcoded to default.redis7 in elasticache.tf. Bump the family there when moving to a new major."
  }
}

variable "redis_auth_token" {
  type        = string
  description = "AUTH token for both ElastiCache replication groups (#56 — set at creation; adding one later forces a disruptive rotation). REQUIRED and sensitive: supply via TF_VAR_redis_auth_token (never in committed tfvars). Generate e.g. `openssl rand -base64 32` (16-128 chars, no / \" @ control chars). D2 wires it into rediss://default:<token>@<host>:6379 URIs — node-redis parses it from the URL, zero code change."
  sensitive   = true
}

variable "redis_main_node_type" {
  type        = string
  description = "Node type for the REDIS_URI group (sessions/rate limits/queue coordination). 2 nodes (Multi-AZ) ≈ 2× ~$16/mo."
  default     = "cache.t4g.small"
}

variable "redis_cache_node_type" {
  type        = string
  description = "Node type for the REDIS_CACHE_URI group (rebuildable cache). 2 nodes (Multi-AZ) ≈ 2× ~$8/mo."
  default     = "cache.t4g.micro"
}

# ---------------------------------------------------------------------------
# Phase C6 — app S3 buckets.
# ---------------------------------------------------------------------------

variable "app_s3_noncurrent_version_retention_days" {
  type        = number
  description = "Days to keep NONCURRENT object versions in the 9 app buckets before lifecycle expiry. Required versioning would otherwise keep every superseded version forever (unbounded growth on write-heavy buckets). Current objects are never expired here — apps manage their own object lifetimes. 30d default (operator decision 2026-08-15, #64)."
  default     = 30

  validation {
    condition     = var.app_s3_noncurrent_version_retention_days >= 1
    error_message = "app_s3_noncurrent_version_retention_days must be >= 1 (0/absent would mean unbounded version growth)."
  }
}

variable "app_s3_multipart_abort_days" {
  type        = number
  description = "Days after initiation to abort incomplete multipart uploads in the 9 app buckets, so failed large uploads (data-sources) don't linger as invisible storage. 7d default (#64)."
  default     = 7

  validation {
    condition     = var.app_s3_multipart_abort_days >= 1
    error_message = "app_s3_multipart_abort_days must be >= 1."
  }
}

variable "app_s3_intelligent_tiering_days" {
  type        = number
  description = "Days before CURRENT objects in the app buckets transition to INTELLIGENT_TIERING (#310). IT has no retrieval or monitoring fee, so this only moves untouched objects to cheaper tiers; objects still read monthly stay Standard-priced. 30d default."
  default     = 30

  validation {
    condition     = var.app_s3_intelligent_tiering_days >= 1
    error_message = "app_s3_intelligent_tiering_days must be >= 1."
  }
}

# ---------------------------------------------------------------------------
# Phase C3 — OpenSearch Service domain.
# ---------------------------------------------------------------------------

variable "opensearch_engine_version" {
  type        = string
  description = <<EOF
OpenSearch engine version for the C3 domain. REQUIRED — no default, so a plan
cannot silently pick a version; the operator pins one explicitly. The newest
2.x in ap-southeast-2 is OpenSearch_2.19 (`aws opensearch list-versions`,
checked live 2026-08-16). Pinned to the 2.x line deliberately: the app's
client swap (PR #67) uses @opensearch-project/opensearch 2.13, the 2.x
server-line client; moving to 3.x later is a reviewed pair of bumps (engine +
client).
EOF
  validation {
    # 2.x line only (TICKET-C3 scope): the client swap (PR #67) pins
    # opensearch-js 2.13, the 2.x server-line client. A 1.x/3.x value must
    # fail here, not at the AWS API or — worse — in the app.
    condition     = can(regex("^OpenSearch_2\\.[0-9]+$", var.opensearch_engine_version))
    error_message = "opensearch_engine_version must be a 2.x version of the form \"OpenSearch_2.19\" (the aws opensearch list-versions form) — 1.x/3.x are out of C3 scope (client pin is the 2.x line)."
  }
}

variable "opensearch_instance_type" {
  type        = string
  description = "Instance type for the OpenSearch data nodes. t3.small.search x2 — the sizing/capacity/availability decision (incl. the accepted AWS 'avoid t3.small in production' trade-off and upgrade triggers) is recorded on issue #9 (2026-08-16). Changing the type: re-check the ebs_size ceiling (opensearch_ebs_size_gb) against describe-instance-type-limits for the new type."
  default     = "t3.small.search"
}

variable "opensearch_instance_count" {
  type        = number
  description = "Number of OpenSearch data nodes. 2 (one per AZ across the first two private subnets, zone-aware). The floor is enforced at 2 because zone_awareness_enabled is true in opensearch.tf — a single node fails at the AWS API."
  default     = 2

  validation {
    condition     = var.opensearch_instance_count >= 2 && var.opensearch_instance_count <= 6
    error_message = "opensearch_instance_count must be 2-6 nodes (zone_awareness_enabled=true requires >= 2)."
  }
}

variable "opensearch_ebs_size_gb" {
  type        = number
  description = "EBS storage (gp3) per data node. 20 GB to start for the 3 live index families; resize up in place (no downtime) as analytics volumes grow. Ceiling = the gp3 MaximumVolumeSize for the instance type (t3.small.search @ OpenSearch_2.19, ap-southeast-2: 100 GiB, live-checked 2026-08-16 via describe-instance-type-limits) — revisit if opensearch_instance_type changes."
  default     = 20

  validation {
    condition     = var.opensearch_ebs_size_gb >= 10 && var.opensearch_ebs_size_gb <= 100
    error_message = "opensearch_ebs_size_gb must be 10-100 GB per node (t3.small.search gp3 MaximumVolumeSize = 100 GiB — describe-instance-type-limits; revisit if the instance type changes)."
  }
}

variable "opensearch_master_username" {
  type        = string
  description = "Master user for fine-grained access control (internal user database) — becomes the app's ELASTICSEARCH_USERNAME at D2. Not secret (basic-auth username); the password is the secret half."
  default     = "prossima_master"
}

variable "opensearch_master_password" {
  type        = string
  description = <<EOF
Password for the OpenSearch master user (advanced_security_options). REQUIRED
and sensitive — supply via TF_VAR_opensearch_master_password, never in
committed tfvars; persisted in the gitignored .env.aws-prod-opensearch.local.
OpenSearch's master-user password policy needs 8-128 chars (AWS caps
MasterUserPassword at 128) with upper+lower+digit+special — generate with the
rejection loop in README C3 (plain hex FAILS the policy, unlike the
redis/qdrant tokens; a single `openssl rand -base64 24` draw fails ~36% of
the time — base64's only specials are + and /). DISCLOSURE: the value is in
Terraform state (same class as the C2 redis token; the C4 qdrant key follows
the same pattern). Rotation + the D7 Secrets-Manager move: README C3.
EOF
  sensitive   = true

  validation {
    # RE2 has no lookaheads — spell the charset classes out instead.
    condition = (
      length(var.opensearch_master_password) >= 8 &&
      length(var.opensearch_master_password) <= 128 &&
      can(regex("[a-z]", var.opensearch_master_password)) &&
      can(regex("[A-Z]", var.opensearch_master_password)) &&
      can(regex("[0-9]", var.opensearch_master_password)) &&
      can(regex("[^A-Za-z0-9]", var.opensearch_master_password))
    )
    error_message = "opensearch_master_password must be 8-128 chars (AWS MasterUserPassword cap: 128) with upper+lower case, a digit, and a special character (OpenSearch master-user policy; see the README C3 generator loop)."
  }
}


# ---------------------------------------------------------------------------
# Phase C4 — Qdrant on EC2 (primary + secondary, authenticated).
# ---------------------------------------------------------------------------

variable "qdrant_api_key" {
  type        = string
  description = <<EOF
API key for both Qdrant nodes (QDRANT__SERVICE__API_KEY at boot). REQUIRED and
sensitive — supply via TF_VAR_qdrant_api_key, never in committed tfvars.
AUTH IS MANDATORY: core reads QDRANT_CLUSTER_0_API_KEY alongside
QDRANT_CLUSTER_0_URL (core/src/data_sources/qdrant.rs:82-101) and REFUSES TO
BOOT without the key (core/bin/core_api.rs:92). Generate once and keep it in
the gitignored .env.aws-prod-qdrant.local (0600, repo root):
  openssl rand -hex 24        # 48 hex chars
DISCLOSURE: the key is injected through user_data, so it IS in Terraform state
(same class as the C2 redis auth token). Rotation + the D7 Secrets-Manager
move: README Phase C4.
EOF
  sensitive   = true

  validation {
    condition     = can(regex("^\\S{16,128}$", var.qdrant_api_key))
    error_message = "qdrant_api_key must be 16-128 chars with no whitespace (recommended: openssl rand -hex 24)."
  }
}

variable "qdrant_image" {
  type        = string
  description = "Qdrant container image (docker-compose topology parity). Pinned by exact tag in tfvars — never :latest (the runbook bump is a reviewed tfvars change; with pinned private IPs + retained volumes it is a safe instance replacement)."
  default     = "qdrant/qdrant:v1.18.3"

  validation {
    condition     = can(regex("^qdrant/qdrant:v[0-9]+\\.[0-9]+\\.[0-9]+$", var.qdrant_image))
    error_message = "qdrant_image must be an exact version tag, e.g. \"qdrant/qdrant:v1.18.3\" (floating tags/:latest are rejected)."
  }
}

variable "qdrant_instance_type" {
  type        = string
  description = "Instance class for both Qdrant nodes. t4g.medium (Graviton, 4GB) per operator decision 2026-08-16: collections run scalar-int8 quantization with always_ram=true + memmap, which is RAM-hungry. linux/arm64 image verified for v1.18.3."
  default     = "t4g.medium"
}

variable "qdrant_deletion_protection" {
  type        = bool
  description = <<EOF
EC2 termination protection (disable_api_termination) on both nodes — the EC2
analog of db_deletion_protection (C1). Defaults to TRUE: the prod nodes must
survive a stray Terminate call once they hold collections. Flipping this to
false and APPLYING is also the preliminary step of every guarded flow that
replaces an instance (key/cert/image/AMI roll, README "Staged rollout") and
of teardown: set false in tfvars, run ./tf.sh apply (in-place attribute
update only), do the replacement/destroy, then restore true and apply again.
The instances deliberately carry NO Terraform prevent_destroy — only the
state-bearing aws_ebs_volume does.
EOF
  default     = true
}

variable "qdrant_storage_gb" {
  type        = number
  description = "gp3 EBS size (GB) per node for /qdrant/storage. 50 to start (matches the C1 RDS posture); resize (modify, not recreate — the volume is a separate aws_ebs_volume) as collections grow."
  default     = 50

  validation {
    condition     = var.qdrant_storage_gb >= 10 && var.qdrant_storage_gb <= 16384
    error_message = "qdrant_storage_gb must be 10-16384 GB (gp3 limits)."
  }
}

variable "qdrant_backup_retention_days" {
  type        = number
  description = "AWS Backup retention (days) for the daily Qdrant data-volume snapshots — the F4 failover runbook's restore window. 30 default, mirroring the C1 RDS PITR posture."
  default     = 30

  validation {
    condition     = var.qdrant_backup_retention_days >= 7 && var.qdrant_backup_retention_days <= 365
    error_message = "qdrant_backup_retention_days must be 7-365 days (>= 7 keeps at least a week of dailies)."
  }
}

# ---------------------------------------------------------------------------
# Phase C5 - Self-hosted Temporal on ECS (temporal.tf).
# ---------------------------------------------------------------------------

variable "temporal_db_engine_version" {
  type        = string
  description = "PostgreSQL engine version for the Temporal RDS instance. Pinned in tfvars (same line as the app RDS pin; bump both deliberately, reviewed)."
}

variable "temporal_db_engine_major" {
  type        = string
  description = "Major version for the parameter-group family (e.g. \"16\" -> postgres16). Derived from the same pin in tfvars."
}

variable "temporal_db_instance_class" {
  type        = string
  description = "Instance class for the Temporal RDS. t4g.small Multi-AZ per operator decision 2026-08-18 (D2): matches the C1 app posture."
  default     = "db.t4g.small"
}

variable "temporal_db_allocated_storage_gb" {
  type        = number
  description = "gp3 allocation for the Temporal RDS. 20 to start (workflow/event history grows slowly at beta scale); resize in place as needed."
  default     = 20

  validation {
    condition     = var.temporal_db_allocated_storage_gb >= 20 && var.temporal_db_allocated_storage_gb <= 16384
    error_message = "temporal_db_allocated_storage_gb must be 20-16384 GB (gp3 limits)."
  }
}

variable "temporal_db_multi_az" {
  type        = bool
  description = "Multi-AZ for the Temporal RDS (operator decision D2, 2026-08-18: TRUE - matches the C1 posture; a Temporal DB outage stalls all workflows)."
  default     = true
}

variable "temporal_db_backup_retention_days" {
  type        = number
  description = "Automated-backup retention (enables PITR) for the Temporal RDS. 7 mirrors the app posture."
  default     = 7

  validation {
    condition     = var.temporal_db_backup_retention_days >= 1 && var.temporal_db_backup_retention_days <= 35
    error_message = "temporal_db_backup_retention_days must be 1-35 days."
  }
}

variable "temporal_db_deletion_protection" {
  type        = bool
  description = "RDS deletion protection on the Temporal instance (same break-glass flow as C1: flip to false here AND prevent_destroy in temporal.tf, then apply)."
  default     = true
}

variable "temporal_db_skip_final_snapshot" {
  type        = bool
  description = "Skip the final snapshot on destroy (teardown convenience; default false = keep a final snapshot)."
  default     = false
}

variable "temporal_opensearch_engine_version" {
  type        = string
  description = "OpenSearch engine version for the Temporal visibility domain. REQUIRED (no default - the operator pins explicitly, C1/C3 house pattern). Pinned to the 2.x line: auto-setup talks the ES-v7 lineage (ES_VERSION=v7) and OpenSearch 2.x is the ES-7.10-compatible server for it."
}

variable "temporal_opensearch_instance_type" {
  type        = string
  description = "Instance class for the Temporal visibility domain. t3.small.search x2 per operator decision 2026-08-18 (D3) - visibility is derived/degradable data."
  default     = "t3.small.search"
}

variable "temporal_opensearch_instance_count" {
  type        = number
  description = "Data-node count for the Temporal visibility domain (2 = zone-aware pair; same accepted AZ-loss posture as the app domain)."
  default     = 2

  validation {
    condition     = var.temporal_opensearch_instance_count == 2
    error_message = "temporal_opensearch_instance_count must be 2 (zone-aware pair across 2 AZs; 1 disables zone awareness, >2 changes the recorded D3 sizing decision)."
  }
}

variable "temporal_opensearch_ebs_size_gb" {
  type        = number
  description = "gp3 per-node volume for the Temporal visibility domain. 20 matches the app domain; visibility indices are small at beta scale."
  default     = 20

  validation {
    condition     = var.temporal_opensearch_ebs_size_gb >= 10 && var.temporal_opensearch_ebs_size_gb <= 100
    error_message = "temporal_opensearch_ebs_size_gb must be 10-100 GB (t3.small.search gp3 ceiling, verified via describe-instance-type-limits at C3)."
  }
}

variable "temporal_bootstrap_image" {
  type        = string
  description = "One-off bootstrap image (auto-setup). Exact-tag pinned; the bootstrap task strips its broken empty-basic-auth curl args (see temporal.tf)."
  default     = "temporalio/auto-setup:1.25.2"

  validation {
    condition     = can(regex("^temporalio/auto-setup:[0-9]+\\.[0-9]+\\.[0-9]+$", var.temporal_bootstrap_image))
    error_message = "temporal_bootstrap_image must be an exact 3-part version tag of temporalio/auto-setup."
  }
}

variable "temporal_image" {
  type        = string
  description = "temporalio/auto-setup image (all-in-one server). REQUIRED (no default - pinned in tfvars, never :latest). Multi-arch (amd64/arm64) verified against Docker Hub 2026-08-18; arm64 matches the Graviton Fargate runtime."

  validation {
    condition     = can(regex("^temporalio/server:[0-9]+\\.[0-9]+\\.[0-9]+$", var.temporal_image))
    error_message = "temporal_image must be an exact 3-part tag of temporalio/server (the long-running service; bootstrap uses temporal_bootstrap_image)."
  }
}

# ---------------------------------------------------------------------------
# Phase D1 - Public ALB (alb.tf).
# ---------------------------------------------------------------------------

variable "alb_deletion_protection" {
  type        = bool
  description = <<EOF
AWS-level deletion protection on the ALB. Defaults to TRUE - the ALB DNS
name is load-bearing (the Hostinger `app` CNAME targets it; a
destroy+recreate changes it and forces a manual Hostinger edit). Break-glass
for teardown: set false in tfvars and apply BEFORE any terraform destroy
that must remove the ALB (same flow as db_deletion_protection /
qdrant_deletion_protection). The ALB deliberately carries NO Terraform
prevent_destroy - this is the single guard.
EOF
  default     = true
}

variable "alb_access_log_retention_days" {
  type        = number
  description = "Days to keep ALB access-log objects in the dedicated logs bucket (lifecycle expiry). 90 default: an operational-forensics window, not an audit obligation (CloudTrail is the audit trail)."
  default     = 90

  validation {
    condition     = var.alb_access_log_retention_days >= 1
    error_message = "alb_access_log_retention_days must be >= 1 (0/absent would mean unbounded log growth)."
  }
}

variable "alerts_email_endpoints" {
  type        = list(string)
  description = <<EOF
Email addresses subscribed to the D7 alerts SNS topic (alarms.tf). Each
entry renders one aws_sns_topic_subscription (protocol email) that stays
PENDING until the recipient clicks the confirmation AWS sends them - the
apply-time runbook asserts every subscription reaches CONFIRMED. Empty
default: the PR ships zero subscriptions; the operator fills the list in
tfvars at apply time. An address is config, not a secret.
EOF
  default     = []

  validation {
    condition     = alltrue([for e in var.alerts_email_endpoints : can(regex("^[^@[:space:]]+@[^@[:space:]]+\\.[^@[:space:]]+$", e))])
    error_message = "Each alerts_email_endpoints entry must be a plain email address (the SNS email protocol accepts nothing else)."
  }
}

# ---------------------------------------------------------------------------
# Phase D2 - app services on ECS (ecs_app.tf).
# ---------------------------------------------------------------------------

