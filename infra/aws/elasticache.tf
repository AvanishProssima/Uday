# Phase C2 — ElastiCache Redis (Multi-AZ). Two replication groups, one per app
# URI: `prossima-prod-redis` backs REDIS_URI (sessions / rate limits / queue
# coordination), `prossima-prod-redis-cache` backs REDIS_CACHE_URI (cache).
#
# Security posture (decided 2026-08-15; auth token added 2026-08-15 per #56):
# - transit_encryption_enabled = true  → endpoints REQUIRE TLS. The app's
#   node-redis clients (front/lib/api/redis.ts, connectors redis_client.ts)
#   build from a bare URL, so TLS is enabled purely by the URI scheme:
#   `rediss://host:6379` (D2 sets the env values). NOTE: node-redis defaults
#   to rejectUnauthorized=true and ElastiCache certs chain to the Amazon
#   ElastiCache CA (not in Node's trust store) — a small CA-trust config
#   change is expected at D2 (tracked in #57).
# - at_rest_encryption + foundation CMK, private subnets only.
# - SG: 6379 from var.vpc_cidr only → tightened to the ECS task SG in D2.
# - AUTH token set AT CREATION (#56): cheapest now (adding one to a live
#   group forces a disruptive rotation). The token is a required sensitive
#   variable (TF_VAR_redis_auth_token) — never in committed tfvars. The app
#   needs zero code change: node-redis parses it from the
#   `rediss://default:<token>@host:6379` URI that D2 sets.
#
# Failover: automatic_failover + multi_az (one replica in a second AZ; primary
# endpoint DNS flips on failover). The main group keeps 1 day of snapshots so
# a queue-coordination key loss is recoverable; the cache group keeps none
# (it is, by definition, rebuildable).

resource "aws_elasticache_subnet_group" "app" {
  name       = "${local.name_prefix}-redis-subnet-group"
  subnet_ids = aws_subnet.private[*].id

  tags = merge(local.common_tags, {
    Name  = "${local.name_prefix}-redis-subnet-group"
    Phase = "C"
  })
}

resource "aws_security_group" "redis" {
  name        = "${local.name_prefix}-redis"
  description = "Inbound Redis (6379) from the VPC for the prossima-prod ElastiCache groups."
  vpc_id      = aws_vpc.main.id

  ingress {
    description     = "Redis from the D2 app-task SG (tightened from vpc_cidr in Phase D2)"
    from_port       = 6379
    to_port         = 6379
    protocol        = "tcp"
    security_groups = [aws_security_group.d2_app_task.id]
  }

  egress {
    description = "All egress (ElastiCache does not initiate; retained for monitoring)"
    from_port   = 0
    to_port     = 0
    protocol    = "-1"
    cidr_blocks = ["0.0.0.0/0"]
  }

  tags = merge(local.common_tags, {
    Name  = "${local.name_prefix}-redis-sg"
    Phase = "C"
  })
}

# REDIS_URI — sessions / rate limits / queue coordination.
resource "aws_elasticache_replication_group" "main" {
  replication_group_id = "${local.name_prefix}-redis"
  description          = "prossima-prod main Redis (REDIS_URI) - sessions, rate limits, queue coordination."

  engine               = "redis"
  engine_version       = var.redis_engine_version
  node_type            = var.redis_main_node_type
  parameter_group_name = "default.redis7" # family must match engine major

  # HA: 1 replica in a second AZ, automatic failover, Multi-AZ enabled.
  num_cache_clusters         = 2
  automatic_failover_enabled = true
  multi_az_enabled           = true

  # Encryption: TLS in transit (required by the rediss:// URIs), CMK at rest.
  # transit_encryption is also REQUIRED by AWS when auth_token is set.
  transit_encryption_enabled = true
  at_rest_encryption_enabled = true
  kms_key_id                 = aws_kms_key.foundation.arn

  # AUTH at creation (#56) — required sensitive var, supplied via
  # TF_VAR_redis_auth_token (see README C2). Not in committed tfvars.
  auth_token = var.redis_auth_token

  # 1 day of snapshots: the main group holds coordination state worth a
  # rollback window (cache group below keeps none).
  snapshot_retention_limit = 1
  snapshot_window          = "16:00-17:00" # ap-southeast-2 off-peak-ish

  subnet_group_name  = aws_elasticache_subnet_group.app.name
  security_group_ids = [aws_security_group.redis.id]
  port               = 6379

  tags = merge(local.common_tags, {
    Name  = "${local.name_prefix}-redis"
    Phase = "C"
  })

  # prevent_destroy must be a literal bool (Terraform forbids a variable
  # here). ElastiCache has no deletion_protection / final-snapshot lever, so
  # this is the ONLY fail-closed control — this group holds sessions / rate
  # limits / queue coordination that a plain delete destroys with no final
  # snapshot. To destroy for a greenfield teardown, flip this to false IN
  # CODE (the break-glass) — see README "Teardown". Mirrors rds.tf.
  lifecycle {
    prevent_destroy = true
  }
}

# REDIS_CACHE_URI — pure cache, rebuildable, no snapshots, smaller nodes.
resource "aws_elasticache_replication_group" "cache" {
  replication_group_id = "${local.name_prefix}-redis-cache"
  description          = "prossima-prod cache Redis (REDIS_CACHE_URI) - rebuildable cache."

  engine               = "redis"
  engine_version       = var.redis_engine_version
  node_type            = var.redis_cache_node_type
  parameter_group_name = "default.redis7"

  num_cache_clusters         = 2
  automatic_failover_enabled = true
  multi_az_enabled           = true

  transit_encryption_enabled = true
  at_rest_encryption_enabled = true
  kms_key_id                 = aws_kms_key.foundation.arn

  # AUTH at creation (#56) — same token var as the main group.
  auth_token = var.redis_auth_token

  subnet_group_name  = aws_elasticache_subnet_group.app.name
  security_group_ids = [aws_security_group.redis.id]
  port               = 6379

  tags = merge(local.common_tags, {
    Name  = "${local.name_prefix}-redis-cache"
    Phase = "C"
  })

  # Same break-glass as the main group: even though the cache is
  # rebuildable, an accidental destroy takes the whole serving path down
  # until it is re-created (~10-15 min) — and Terraform would silently
  # treat any resource rename here as delete+create.
  lifecycle {
    prevent_destroy = true
  }
}
