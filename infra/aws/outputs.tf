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

# Phase D0 (#53) — connectors bucket names (D2 wires the env values) + the
# connectors task policy. Same purpose→name / purpose→env-var pair shape as
# the C6 app-bucket outputs above.
output "connectors_bucket_names" {
  description = "purpose → bucket name for the 2 connectors buckets (tmp-sync, webhook-router-config). Pair with connectors_bucket_env_vars (same keys)."
  value       = { for k, b in aws_s3_bucket.connectors : k => b.id }
}

output "connectors_task_s3_policy_arn" {
  description = "IAM policy granting the future connectors task role (D2) access scoped to the 2 connectors buckets."
  value       = aws_iam_policy.connectors_task_s3.arn
}

output "connectors_bucket_env_vars" {
  description = "purpose → env var name (DUST_TMP_SYNC_BUCKET_NAME, GCP_WEBHOOK_ROUTER_CONFIG_BUCKET — names kept as the connectors config reads them today). Same keys as connectors_bucket_names."
  value       = local.connectors_buckets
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

# No aggregate env-vars map here on purpose: a map an automation path might
# iterate key→env-var cannot carry the password (Terraform never emits it), so
# a mixed map would put prose under ELASTICSEARCH_PASSWORD and auth would fail
# if installed verbatim (review finding, PR #68). D2 consumes
# opensearch_endpoint + opensearch_master_username directly; the password is a
# task secret from the operator-held .env.aws-prod-opensearch.local (D7: a
# Secrets Manager ARN — to be exposed as its own output when that secret
# exists). Mirrors the merged-sibling pattern (names/real values only).


# ---------------------------------------------------------------------------
# Phase C4 — Qdrant outputs (consumed by D2 task defs + D7 Secrets).
# ---------------------------------------------------------------------------

# THE app-facing endpoint: core reads exactly QDRANT_CLUSTER_0_URL and
# QDRANT_CLUSTER_0_API_KEY (qdrant.rs:82-101; without the key core refuses to
# boot). https:// (service TLS is always on — epic #1 "TLS everywhere"):
# qdrant-client 1.18 builds a TLS channel from an https:// URL using the OS
# trust store, so the client host must carry qdrant_ca_cert (D2 bakes it into
# the core image; the smoke runbook installs it into the operator host). The
# IP is PINNED (high host offset of private subnet 0 — see the qdrant.tf
# locals), so this URL is stable across instance replacements; it only moves
# if vpc_cidr itself changes (a reviewed replace-everything event).
output "qdrant_grpc_url" {
  description = "QDRANT_CLUSTER_0_URL value for D2: https://<primary private ip>:6334 (gRPC, TLS + API-key authenticated, VPC-internal; client must trust qdrant_ca_cert)."
  value       = local.qdrant_grpc_url
}

output "qdrant_rest_endpoints" {
  description = "REST endpoints (6333, TLS) per node for smokes/runbooks — curl --cacert <ca.pem> /readyz and /cluster with the api-key header (see README C4 + scripts/qdrant-smoke.sh)."
  value = {
    primary   = "https://${aws_instance.qdrant_primary.private_ip}:6333"
    secondary = "https://${aws_instance.qdrant_secondary.private_ip}:6333"
  }
}

# PUBLIC material (a CA certificate is not a secret — it is handed to every
# client): the PEM of the internal CA that signed both node certificates.
# Clients that verify TLS (core via the OS trust store, the smoke, SSM
# curl) need this present as a trusted root.
output "qdrant_ca_cert" {
  description = "PEM of the Qdrant internal CA. D2: bake into the core task image (qdrant-client 1.18 reads the OS trust store only — no CA-pinning API). Smoke/local: install into the host trust store (README C4)."
  value       = tls_self_signed_cert.qdrant_ca.cert_pem
}

output "qdrant_private_ips" {
  description = "Pinned private IPs per node (gossip 6335 URIs derive from these; stable across instance replacement by design)."
  value = {
    primary   = aws_instance.qdrant_primary.private_ip
    secondary = aws_instance.qdrant_secondary.private_ip
  }
}

output "qdrant_security_group_id" {
  description = "SG in front of the Qdrant nodes. D2 tightens client access by adding ingress rules TO this SG with the ECS task SG as the SOURCE for 6333/6334, while RETAINING the self-referencing peer rules (6333/6334/6335 between the nodes themselves)."
  value       = aws_security_group.qdrant.id
}

output "qdrant_storage_volume_arns" {
  description = "ARNs of the two /qdrant/storage gp3 volumes (AWS Backup selection + F4 failover runbook restore path)."
  value       = { for k, v in aws_ebs_volume.qdrant_storage : k => v.arn }
}

# Load-bearing for D2 (companion to app_bucket_env_vars): env vars the
# Qdrant cluster feeds core-api, following the app_bucket_names /
# app_bucket_env_vars separation — this map contains ONLY real, directly
# deployable values (safe to paste into a task definition as-is).
output "qdrant_env_vars" {
  description = "Non-secret env vars core-api needs for Qdrant — directly deployable values only (see qdrant_secret_env_vars for the secret side)."
  value = {
    QDRANT_CLUSTER_0_URL = local.qdrant_grpc_url
  }
}

# The secret side, NAMES + SOURCES only — never values. A D2 consumer
# iterating this map wires each NAME as an ECS task secret from the stated
# source; the API-key value itself is operator-held (gitignored
# .env.aws-prod-qdrant.local) and is never emitted by Terraform.
output "qdrant_secret_env_vars" {
  description = "Secret env var NAME -> source-of-truth (value NEVER emitted): QDRANT_CLUSTER_0_API_KEY comes from .env.aws-prod-qdrant.local (TF_VAR_qdrant_api_key); D2 wires it as an ECS task secret; D7 moves it to Secrets Manager. core refuses to boot without it."
  value = {
    QDRANT_CLUSTER_0_API_KEY = "operator-held: .env.aws-prod-qdrant.local (gitignored) -> D2 ECS task secret -> D7 Secrets Manager"
  }
}

# ---------------------------------------------------------------------------
# Phase C5 - Self-hosted Temporal outputs (consumed by the C5 DoD runbook,
# then D2 task env / D5 Cloud Map).
# ---------------------------------------------------------------------------

output "temporal_rds_endpoint" {
  description = "Host of the Temporal RDS instance (no port suffix). NOT wired into app env - Temporal's own persistence."
  value       = aws_db_instance.temporal.address
}

output "temporal_rds_master_secret_arn" {
  description = "RDS-managed master-secret ARN. Read only by the temporal task execution role; D7 adopts it into the secrets inventory."
  value       = aws_db_instance.temporal.master_user_secret[0].secret_arn
}

output "temporal_opensearch_endpoint" {
  description = "VPC-private endpoint host of the Temporal visibility domain (no scheme). Consumed by the temporal task env only."
  value       = aws_opensearch_domain.temporal.endpoint
}

output "temporal_ecs_cluster_name" {
  description = "The ECS cluster created in C5 (decision D1) - D2's app task definitions and services REUSE this cluster."
  value       = aws_ecs_cluster.main.name
}

output "temporal_task_security_group_id" {
  description = "SG of the Temporal task - the D2 app task SGs are granted 7233 ingress against THIS id (the tighten step)."
  value       = aws_security_group.temporal_task.id
}

# ---------------------------------------------------------------------------
# Phase D1 - Public ALB + Route53 zone/ACM cert outputs (consumed by the
# Hostinger record, the D1 DoD runbook, and D2 ECS wiring). All D1 outputs
# live HERE - not in alb.tf/route53.tf - so the downstream contract reads
# from one file (review finding GEN1, PR #82).
# ---------------------------------------------------------------------------

output "alb_dns_name" {
  description = "DNS name of the public ALB. THE HOSTINGER HANDOFF: the operator adds ONE record at Hostinger (type CNAME, name `app`, value = this output). D2 wires it into the app URL env."
  value       = aws_lb.app.dns_name
}

output "alb_zone_id" {
  description = "Route53 canonical hosted-zone ID of the ALB (for alias records from any delegated zone; the dormant-zone alias already exists in alb.tf)."
  value       = aws_lb.app.zone_id
}

output "alb_security_group_id" {
  description = "SG of the public ALB. D2 references it as the SOURCE of the front-api task SG ingress (port 3000 from THIS id, not from 0.0.0.0/0)."
  value       = aws_security_group.alb.id
}

output "front_api_target_group_arn" {
  description = "ARN of the front-api target group. D2's ECS service registers its tasks against this."
  value       = aws_lb_target_group.front_api.arn
}

output "front_api_target_group_name" {
  description = "Name of the front-api target group (CLI convenience: aws elbv2 describe-target-health --target-group-name)."
  value       = aws_lb_target_group.front_api.name
}

output "alb_logs_bucket_name" {
  description = "Name of the dedicated ALB access-logs bucket. Teardown/retention policy (README Phase D1 Teardown): RETAIN by default (no force_destroy - a naive destroy fails loudly with BucketNotEmpty); explicit deletion = empty it first with `aws s3 rm s3://<this> --recursive`."
  value       = aws_s3_bucket.alb_logs.id
}

output "app_zone_nameservers" {
  description = "The zone's four nameservers. INFORMATIONAL ONLY today - delegation was abandoned (Hostinger has no NS record type). Purpose: a future full-domain transfer must DELEGATE app.prossimatech.com from the new prossimatech.com parent zone to THESE nameservers (NS record set) before the in-zone alias answers; the live DNS path until then is the ONE Hostinger CNAME to the ALB (output alb_dns_name, README Phase D1)."
  value       = aws_route53_zone.app.name_servers
}

output "app_cert_validation_record" {
  description = "The ONE CNAME to add at HOSTINGER (type CNAME, name = first value, target = second). Cert issues minutes after propagation."
  value = {
    for dvo in aws_acm_certificate.app.domain_validation_options :
    dvo.domain_name => {
      record_name  = dvo.resource_record_name
      record_value = dvo.resource_record_value
    }
  }
}

# C7 (#50): public S3 delivery via CloudFront + OAC (cloudfront.tf).
output "assets_acm_validation_record" {
  description = "The ONE Hostinger DNS row that validates the assets cert: CNAME with this name -> this value (ACM renews off it automatically)."
  value = {
    # domain_validation_options is a SET - single-domain cert, so exactly
    # one element, but it must be converted to a list to index.
    name  = tolist(aws_acm_certificate.assets.domain_validation_options)[0].resource_record_name
    type  = tolist(aws_acm_certificate.assets.domain_validation_options)[0].resource_record_type
    value = tolist(aws_acm_certificate.assets.domain_validation_options)[0].resource_record_value
  }
}

output "assets_cloudfront_domain" {
  description = "The distribution's domain - the target of the Hostinger `assets` CNAME row."
  value       = aws_cloudfront_distribution.assets.domain_name
}

output "s3_public_base_url" {
  description = "The S3_PUBLIC_BASE_URL value the front family env carries (ecs_app.tf reads the same local - public_urls.assets)."
  value       = local.public_urls.assets
}

# D7 (#155/#19): the alerts topic - the destination of every alarm and page
# in alarms.tf. Informational for runbooks; the resources reference it
# directly.
output "alerts_topic_arn" {
  description = "The D7 alerts SNS topic ARN (alarms.tf) - where every alarm/page publishes."
  value       = aws_sns_topic.alerts.arn
}

# E4 (#24): the E2B template-builder ECR pull key - stage both parts into the
# gitignored .env.aws-prod-sbx-ecr.local (SBX_AWS_ECR_ACCESS_KEY_ID /
# SBX_AWS_ECR_SECRET_ACCESS_KEY) for host-side template builds. Retrieval
# only; rotation = replace the aws_iam_access_key resource.
output "sbx_ecr_pull_access_key_id" {
  description = "Access key id of the E2B template-builder ECR pull user (prossima-prod-sbx-ecr-pull)."
  value       = aws_iam_access_key.sbx_ecr_pull.id
  sensitive   = true
}

output "sbx_ecr_pull_secret_access_key" {
  description = "Secret access key of the E2B template-builder ECR pull user - stage into .env.aws-prod-sbx-ecr.local, never commit."
  value       = aws_iam_access_key.sbx_ecr_pull.secret
  sensitive   = true
}
