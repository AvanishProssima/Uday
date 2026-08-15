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
# Phase C4 — Qdrant outputs (consumed by D2 task defs + D7 Secrets).
# ---------------------------------------------------------------------------

# THE app-facing endpoint: core reads exactly QDRANT_CLUSTER_0_URL and
# QDRANT_CLUSTER_0_API_KEY (qdrant.rs:82-101; without the key core refuses to
# boot). http:// scheme on 6334 is what qdrant-client 1.18 builds an insecure
# (VPC-internal) channel from — identical shape to the local-dev
# http://localhost:6334. The IP is PINNED (high host offset of private
# subnet 0 — see the qdrant.tf locals), so this URL is stable across
# instance replacements; it only moves if vpc_cidr itself changes (a
# reviewed replace-everything event).
output "qdrant_grpc_url" {
  description = "QDRANT_CLUSTER_0_URL value for D2: http://<primary private ip>:6334 (gRPC, API-key authenticated, VPC-internal)."
  value       = local.qdrant_grpc_url
}

output "qdrant_rest_endpoints" {
  description = "REST endpoints (6333) per node for smokes/runbooks — curl /readyz and /clusterz with the api-key header (see README C4)."
  value = {
    primary   = "http://${aws_instance.qdrant_primary.private_ip}:6333"
    secondary = "http://${aws_instance.qdrant_secondary.private_ip}:6333"
  }
}

output "qdrant_private_ips" {
  description = "Pinned private IPs per node (gossip 6335 URIs derive from these; stable across instance replacement by design)."
  value = {
    primary   = aws_instance.qdrant_primary.private_ip
    secondary = aws_instance.qdrant_secondary.private_ip
  }
}

output "qdrant_security_group_id" {
  description = "SG in front of the Qdrant nodes (6333/6334/6335 from vpc_cidr) — reference as a source in D2's ECS task SG to tighten ingress."
  value       = aws_security_group.qdrant.id
}

output "qdrant_storage_volume_arns" {
  description = "ARNs of the two /qdrant/storage gp3 volumes (AWS Backup selection + F4 failover runbook restore path)."
  value       = { for k, v in aws_ebs_volume.qdrant_storage : k => v.arn }
}

# Load-bearing for D2 (companion to app_bucket_env_vars): the env vars the
# Qdrant cluster feeds core-api. Deliberately MIXED semantics, stated here
# honestly: the URL is a REAL value (same local as qdrant_grpc_url); the API
# key entry is an explicit PLACEHOLDER STRING pointing at the secret's
# source — the value itself is operator-held (gitignored
# .env.aws-prod-qdrant.local), never emitted by Terraform. D2 wires the key
# as a task secret; D7 moves it to Secrets Manager.
output "qdrant_env_vars" {
  description = "Env vars core-api needs for Qdrant: QDRANT_CLUSTER_0_URL (real value here) + QDRANT_CLUSTER_0_API_KEY (PLACEHOLDER STRING — secret never emitted; see .env.aws-prod-qdrant.local; core refuses to boot without it)."
  value = {
    QDRANT_CLUSTER_0_URL     = local.qdrant_grpc_url
    QDRANT_CLUSTER_0_API_KEY = "(sensitive — operator-held in .env.aws-prod-qdrant.local; D2 task secret, D7 Secrets Manager)"
  }
}
