# Outputs consumed by later phases (C2 ElastiCache, C4 Qdrant, D1 ALB, D2 ECS,
# D5 Cloud Map, F1 WAF all reference these). Kept explicit so a downstream
# `terraform_remote_state` read is unambiguous.

output "vpc_id" {
  description = "ID of the foundation VPC."
  value       = aws_vpc.main.id
}

output "vpc_cidr" {
  description = "CIDR block of the foundation VPC."
  value       = aws_vpc.main.cidr_block
}

output "public_subnet_ids" {
  description = "Public subnet IDs (ALB lives here in Phase D1)."
  value       = aws_subnet.public[*].id
}

output "private_subnet_ids" {
  description = "Private subnet IDs (ECS tasks, RDS, Qdrant live here)."
  value       = aws_subnet.private[*].id
}

output "az_names" {
  description = "Concrete AZ names in use (capped at az_count)."
  value       = local.az_names
}

output "foundation_kms_key_arn" {
  description = "ARN of the foundation CMK — reused by RDS/ElastiCache/ECR/S3 in later phases."
  value       = aws_kms_key.foundation.arn
}

output "foundation_kms_key_id" {
  description = "ID of the foundation CMK."
  value       = aws_kms_key.foundation.id
}

output "cloudtrail_bucket" {
  description = "CloudTrail S3 bucket name."
  value       = aws_s3_bucket.cloudtrail.id
}

output "vpc_endpoints_security_group_id" {
  description = "SG ID attached to interface VPC endpoints (reusable by app SGs that must reach endpoints)."
  value       = aws_security_group.vpc_endpoints.id
}

# ---------------------------------------------------------------------------
# Phase C1 — Production RDS outputs (consumed by D2 task defs + D7 Secrets).
# ---------------------------------------------------------------------------

output "rds_primary_endpoint" {
  description = "host:port of the primary — populate the 5 *_DATABASE_URI."
  value       = aws_db_instance.primary.endpoint
}

output "rds_primary_address" {
  description = "host (no port) of the primary."
  value       = aws_db_instance.primary.address
}

output "rds_primary_arn" {
  description = "ARN of the primary."
  value       = aws_db_instance.primary.arn
}

output "rds_replica_endpoints" {
  description = "List of host:port for read replicas (empty if var.db_create_read_replica=false) — populate the 4 *_READ_REPLICA_URI."
  value       = aws_db_instance.replica[*].endpoint
}

output "rds_security_group_id" {
  description = "SG in front of the RDS instances — reference as a source in D2's ECS task SG."
  value       = aws_security_group.rds.id
}

output "rds_subnet_group_name" {
  description = "DB subnet group name (foundation private subnets)."
  value       = aws_db_subnet_group.app.name
}

output "rds_parameter_group_name" {
  description = "Parameter group name (postgres16, rds.force_ssl=1)."
  value       = aws_db_parameter_group.app.name
}

output "rds_master_password_secret_arn" {
  description = "Secrets Manager ARN of the RDS-managed master password (fetch with `aws secretsmanager get-secret-value`)."
  value       = aws_db_instance.primary.master_user_secret[0].secret_arn
}

# Phase C2 — ElastiCache Redis endpoints (D2 task defs consume these).
# Use rediss://default:<redis_auth_token>@<host>:<port> URIs: TLS is mandatory
# (transit_encryption_enabled=true) and the AUTH token is set at creation (#56).
# node-redis CA trust for these URIs is tracked in #57.
output "redis_main_endpoint" {
  description = "REDIS_URI host:port (primary endpoint of the main replication group; use rediss:// scheme)."
  value       = try("${aws_elasticache_replication_group.main.primary_endpoint_address}:${aws_elasticache_replication_group.main.port}", null)
}

output "redis_cache_endpoint" {
  description = "REDIS_CACHE_URI host:port (primary endpoint of the cache replication group; use rediss:// scheme)."
  value       = try("${aws_elasticache_replication_group.cache.primary_endpoint_address}:${aws_elasticache_replication_group.cache.port}", null)
}

# Phase C6 — app bucket names (D2 wires the env values) + the task policy.
output "app_bucket_names" {
  description = "purpose → bucket name. Pair with app_bucket_env_vars (same keys) to build the DUST_*/EGRESS env wiring."
  value       = { for k, b in aws_s3_bucket.app : k => b.id }
}

output "front_task_s3_policy_arn" {
  description = "IAM policy granting the future front task role (D2) access scoped to the 9 app buckets (read-only on egress-policy, #64)."
  value       = aws_iam_policy.front_task_s3.arn
}

# Makes the app_buckets map values load-bearing (#64): the env-var name each
# bucket feeds. zipmap with app_bucket_names gives D2 its authoritative
# env-var → bucket-name wiring in one output.
output "app_bucket_env_vars" {
  description = "purpose → env var name (DUST_UPLOAD_BUCKET, ..., EGRESS_PROXY_POLICY_BUCKET). Same keys as app_bucket_names."
  value       = local.app_buckets
}

# ---------------------------------------------------------------------------
# Phase C3 — OpenSearch outputs (consumed by D2 task defs + D7 Secrets).
# ---------------------------------------------------------------------------

# The app keeps its env NAMES (ELASTICSEARCH_URL/USERNAME/PASSWORD — D2 wires
# the values). Endpoint is https + VPC-internal; basic auth against the FGAC
# master user.
output "opensearch_endpoint" {
  description = "ELASTICSEARCH_URL value for D2: https endpoint of the domain (VPC-internal, basic-auth via the FGAC master user)."
  value       = "https://${aws_opensearch_domain.app.endpoint}"
}

output "opensearch_dashboard_endpoint" {
  description = "OpenSearch Dashboards URL (ops/debug; same auth)."
  value       = "https://${aws_opensearch_domain.app.dashboard_endpoint}"
}

output "opensearch_master_username" {
  description = "ELASTICSEARCH_USERNAME value for D2 (the FGAC master user; not secret — the password is)."
  value       = var.opensearch_master_username
}

output "opensearch_security_group_id" {
  description = "SG in front of the domain (443 from vpc_cidr) — reference as a source in D2's ECS task SG to tighten ingress."
  value       = aws_security_group.opensearch.id
}

# Mixed semantics, stated honestly (mirrors the pattern the C4 qdrant
# env-vars output uses): URL +
# username are real values; the password entry is an explicit PLACEHOLDER
# STRING pointing at the secret's source — never emitted by Terraform.
output "opensearch_env_vars" {
  description = "Env vars front-api needs for search/analytics: ELASTICSEARCH_URL + USERNAME (real values) + PASSWORD (PLACEHOLDER STRING — secret never emitted; see .env.aws-prod-opensearch.local)."
  value = {
    ELASTICSEARCH_URL      = "https://${aws_opensearch_domain.app.endpoint}"
    ELASTICSEARCH_USERNAME = var.opensearch_master_username
    ELASTICSEARCH_PASSWORD = "(sensitive — operator-held in .env.aws-prod-opensearch.local; D2 task secret, D7 Secrets Manager)"
  }
}
