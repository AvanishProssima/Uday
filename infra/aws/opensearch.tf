# ---------------------------------------------------------------------------
# Phase C3 — OpenSearch Service domain (the app's Elasticsearch replacement).
#
# front talks to the search/analytics cluster via basic auth
# (ELASTICSEARCH_URL / USERNAME / PASSWORD — same env names as before; the
# ES->OpenSearch CLIENT swap is the C3 code PR #67). Because the domain is
# NOT an Elasticsearch server, the product-check in @elastic/elasticsearch
# would reject it — hence the v2 opensearch client. The query DSL in use is
# 7.x-compatible (no kNN/dense_vector/runtime fields), and analysis-icu
# (user_search's analyzer) ships bundled in the OpenSearch distribution —
# verified post-apply via _cat/plugins (README C3).
#
# AUTH: fine-grained access control with the INTERNAL user database + a
# master user (the app's ELASTICSEARCH_USERNAME/PASSWORD). FGAC requires
# encryption at rest + node-to-node TLS + HTTPS-only — all enabled (and all
# wanted regardless). The domain access policy is the AWS basic-auth
# pattern: allow ES HTTP verbs, Principal "*" — every request must STILL
# present valid basic-auth credentials (FGAC) and comes only from inside
# the VPC (SG 443 from var.vpc_cidr; D2 tightens to the ECS task SG).
#
# ⚠ SECRET-IN-STATE DISCLOSURE (same class as the C2 redis token; the C4
# qdrant key follows the same pattern): master_user_password is injected via the required sensitive var
# opensearch_master_password and lands in Terraform state. Rotation path +
# the D7 (Secrets Manager) move: README C3.
#
# Sizing: t3.small.search x2 across 2 AZs — the workload/capacity/availability
# decision (incl. the accepted AWS "avoid t3.small in production" trade-off
# and the upgrade triggers) is RECORDED on issue #9 (comment 2026-08-16).
# Engine OpenSearch_2.19 — the newest 2.x
# in ap-southeast-2 (list-versions, checked live 2026-08-16); 3.x exists but
# the ticket scopes 2.x and the client pin (opensearch-js 2.13) targets the
# 2.x server line.
# ---------------------------------------------------------------------------

# (1) SG — HTTPS 443 from inside the foundation VPC only. IAM/SG-convergence:
# var.vpc_cidr now (no ECS task SG exists yet); Phase D2 tightens to the ECS
# task security group.
resource "aws_security_group" "opensearch" {
  name        = "${local.name_prefix}-opensearch"
  description = "Inbound HTTPS (443) from the VPC for the ${local.name_prefix} OpenSearch domain."
  vpc_id      = aws_vpc.main.id

  ingress {
    description     = "OpenSearch HTTPS from the D2 app-task SG (tightened from vpc_cidr in Phase D2)"
    from_port       = 443
    to_port         = 443
    protocol        = "tcp"
    security_groups = [aws_security_group.d2_app_task.id]
  }

  egress {
    description = "All egress (managed service; retained for monitoring)"
    from_port   = 0
    to_port     = 0
    protocol    = "-1"
    cidr_blocks = ["0.0.0.0/0"]
  }

  tags = merge(local.common_tags, {
    Name  = "${local.name_prefix}-opensearch-sg"
    Phase = "C"
  })
}

# (2) The domain. Creation takes ~15-45 min (FGAC + VPC + Multi-AZ), and a
# blue/green update can run longer. The provider defaults (create 90m /
# update 180m / delete 90m; aws provider ~> 6.0, locked 6.58.0) are already
# sized for that — no timeouts override (an override that lowers update
# below 180m would kill legitimate blue/green deploys).
#
# prevent_destroy must be a literal bool (Terraform forbids a variable
# here). The domain holds the search + analytics indices (user_search,
# agent_message_analytics, agent_document_outputs) — not reproducible from
# the DB alone (analytics are append-only events). To destroy for a
# greenfield teardown, flip this to false IN CODE (the break-glass) — see
# README "Teardown". Mirrors rds.tf / elasticache.tf / qdrant.tf.
resource "aws_opensearch_domain" "app" {
  domain_name    = "${local.name_prefix}-opensearch"
  engine_version = var.opensearch_engine_version

  # AVAILABILITY TRUTH (review finding 2026-08-17, AWS Multi-AZ docs): 2 data
  # nodes across 2 AZs with NO dedicated masters is NOT AZ-failure available.
  # An OpenSearch cluster needs a majority of master-eligible nodes; losing one
  # of two nodes (an AZ outage) loses quorum — the domain is DOWN until AWS
  # replaces the node (typically minutes, up to tens of minutes). Zone
  # awareness here protects against NODE-level failures and spreads capacity
  # across AZs; it does not provide N-1 availability. This trade-off is
  # EXPLICITLY ACCEPTED by the operator for beta scale (issue #9 sizing
  # amendment, 2026-08-17) — upgrade triggers: dedicated master nodes (3x) or
  # 3 data nodes across 3 AZs when traffic warrants.
  cluster_config {
    instance_type          = var.opensearch_instance_type
    instance_count         = var.opensearch_instance_count
    zone_awareness_enabled = true

    zone_awareness_config {
      availability_zone_count = 2
    }
  }

  ebs_options {
    ebs_enabled = true
    volume_size = var.opensearch_ebs_size_gb
    volume_type = "gp3"
  }

  # TLS everywhere: at rest (foundation CMK), node-to-node, and HTTPS-only
  # client traffic with a modern minimum TLS policy.
  encrypt_at_rest {
    enabled    = true
    kms_key_id = aws_kms_key.foundation.arn
  }

  node_to_node_encryption {
    enabled = true
  }

  domain_endpoint_options {
    enforce_https       = true
    tls_security_policy = "Policy-Min-TLS-1-2-2019-07"
  }

  # Fine-grained access control, internal user database: the app's
  # basic-auth (ELASTICSEARCH_USERNAME/PASSWORD) talks to the master user.
  advanced_security_options {
    enabled                        = true
    internal_user_database_enabled = true

    master_user_options {
      master_user_name     = var.opensearch_master_username
      master_user_password = var.opensearch_master_password
    }
  }

  # Private subnets (first two AZs — matches zone_awareness_config above).
  vpc_options {
    subnet_ids         = [aws_subnet.private[0].id, aws_subnet.private[1].id]
    security_group_ids = [aws_security_group.opensearch.id]
  }

  # Basic-auth pattern per the AWS FGAC docs: the resource policy allows the
  # ES HTTP surface broadly; FGAC still rejects every request without valid
  # credentials, and the SG keeps the endpoint VPC-internal.
  access_policies = jsonencode({
    Version = "2012-10-17"
    Statement = [
      {
        Effect    = "Allow"
        Principal = { AWS = "*" }
        Action    = "es:ESHttp*"
        Resource  = "arn:aws:es:${var.region}:${data.aws_caller_identity.current.account_id}:domain/${local.name_prefix}-opensearch/*"
      },
    ]
  })

  tags = merge(local.common_tags, {
    Name    = "${local.name_prefix}-opensearch"
    Phase   = "C"
    Service = "opensearch"
  })

  lifecycle {
    prevent_destroy = true
  }
}
