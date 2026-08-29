# ---------------------------------------------------------------------------
# Phase D1 - Public ALB (issue #13): the internet TLS entry point.
#
# Topology: client -> ALB (public subnets, TLS 1.2+ on the D1 ACM cert,
# route53.tf) -> front-api target group -> Fargate ip targets in the private
# subnets (registered by the D2 ECS service; none exist yet, so the ALB
# answers 503 - "no registered targets" - until D2/D4; that IS the D1 DoD).
#
# DNS PATH (live): Hostinger owns prossimatech.com and its DNS editor offers
# no NS record type, so the app.prossimatech.com zone (route53.tf) is DORMANT
# - delegation proved impossible. The live record is ONE CNAME the operator
# adds at Hostinger: name "app" -> output alb_dns_name (README Phase D1).
# The Route53 alias record in section (6) is correct but INERT today; it
# becomes the live path only if the domain is ever fully transferred.
#
# DECISIONS (2026-08-19, PR #80):
#   D1-1 ACCESS LOGS ON, dedicated small bucket (NOT the C6 egress-policy
#       bucket): ${prefix}-alb-logs, SSE-S3, lifecycle expiry (90d default).
#       502/latency forensics are needed the moment D2 puts traffic on the
#       ALB; gzipped log volume at beta scale is cents.
#   D1-2 TLS POLICY = ELBSecurityPolicy-TLS13-1-2-2021-06 (TLS 1.3
#       preferred, TLS 1.2 floor, no legacy ciphers).
#   D1-3 idle_timeout = 3600s. The 60s default would cut SSE chat streams
#       during long model pauses - streaming conversations are this ALB's
#       main workload.
#   D1-4 ONE target group AT D1: front-api is the only ALB-facing HTTP
#       service today. front-workers is genuinely worker-only (no HTTP
#       listener; gates on container health / Temporal worker registration).
#       connectors is NOT worker-only - its production Docker default runs
#       start:web on port 3002 serving PUBLIC webhook routes
#       (connectors/src/api_server.ts: /webhooks/<secret>/{slack bot,
#       slack interaction, github, discord app, firecrawl}; webhook URLs
#       handed to external providers are built from CONNECTORS_PUBLIC_URL).
#       DECISION (PR #82 review, recorded on #13; hostname revised
#       2026-08-29 on #112): connectors' public ingress is DEFERRED to
#       D2, landing as a second target group + a HOST-based rule on the
#       existing 443 listener. Hostname: connectors.prossimatech.com
#       (parent-zone name with its own cert SAN) - the original
#       *.app.prossimatech.com wildcard plan (connectors.app...) proved
#       undeployable: Hostinger never serves app.* records from the
#       domain panel. Health ownership moves WITH that target group (its
#       own health check). Inter-service traffic (front-api ->
#       connectors internal API) stays on D5 Cloud Map private DNS - the
#       public surface is webhooks only.
#   D1-5 The ALB carries NO terraform prevent_destroy: it is stateless
#       compute; only its DNS name is load-bearing. AWS-level
#       deletion_protection (var.alb_deletion_protection, default true) is
#       the single guard - the C4 one-belt posture.
#
# NOT HERE (scope gates): ECS services / task definitions (D2), WAF (F1),
# CloudFront (C7-infra), apex-domain anything (Hostinger owns the apex).
# ---------------------------------------------------------------------------

locals {
  # S3 prefix for ALB access logs. Delivery path is
  # <prefix>/AWSLogs/<account>/elasticloadbalancing/<region>/... and the
  # bucket policy must match it exactly - one local so they cannot drift.
  alb_logs_prefix = "alb"
}

# (1) ALB security group. 443 is the real listener; 80 exists ONLY to serve
# the 301 redirect to HTTPS (without 80 ingress the redirect listener is
# unreachable - the connection is refused before it can be redirected).
# Egress is TCP to the VPC only: targets + health checks live in the private
# subnets, and responses to internet clients ride established (SG-tracked)
# flows - the ALB never needs to open a connection to the internet itself.
resource "aws_security_group" "alb" {
  name        = "${local.name_prefix}-alb"
  description = "Inbound HTTPS (443) and redirect-only HTTP (80) from the internet for the ${local.name_prefix} public ALB."
  vpc_id      = aws_vpc.main.id

  ingress {
    description = "HTTPS from the internet"
    from_port   = 443
    to_port     = 443
    protocol    = "tcp"
    cidr_blocks = ["0.0.0.0/0"]
  }

  ingress {
    description = "HTTP from the internet (80-to-443 redirect listener only; never forwarded to targets)"
    from_port   = 80
    to_port     = 80
    protocol    = "tcp"
    cidr_blocks = ["0.0.0.0/0"]
  }

  egress {
    description = "TCP to the VPC (target traffic + health checks in the private subnets)"
    from_port   = 0
    to_port     = 65535
    protocol    = "tcp"
    cidr_blocks = [var.vpc_cidr]
  }

  tags = merge(local.common_tags, {
    Name  = "${local.name_prefix}-alb"
    Phase = "D"
  })
}

# (2) Access-log bucket (D1-1). Dedicated and small: the C6 buckets are the
# app data plane and the egress-policy bucket is E6's store - neither is for
# ALB telemetry. Unversioned (append-only telemetry, bounded by lifecycle
# expiry) and SSE-S3, NOT the foundation CMK: the S3-side PutObject runs as
# the logdelivery service principal and would need key-policy grants to it -
# SSE-S3 is the documented ALB-logs posture (same reasoning as the
# CloudTrail bucket's SSE-S3 note in cloudtrail.tf). No terraform
# prevent_destroy: these logs are operational telemetry, not irreplaceable
# data (CloudTrail is the audit trail) - matches the cloudtrail bucket.
resource "aws_s3_bucket" "alb_logs" {
  bucket = "${local.name_prefix}-alb-logs-${data.aws_caller_identity.current.account_id}"

  tags = merge(local.common_tags, {
    Name  = "${local.name_prefix}-alb-logs"
    Phase = "D"
  })
}

resource "aws_s3_bucket_ownership_controls" "alb_logs" {
  bucket = aws_s3_bucket.alb_logs.id

  rule {
    object_ownership = "BucketOwnerPreferred"
  }
}

resource "aws_s3_bucket_server_side_encryption_configuration" "alb_logs" {
  bucket = aws_s3_bucket.alb_logs.id

  rule {
    apply_server_side_encryption_by_default {
      sse_algorithm = "AES256"
    }
  }
}

resource "aws_s3_bucket_public_access_block" "alb_logs" {
  bucket                  = aws_s3_bucket.alb_logs.id
  block_public_acls       = true
  block_public_policy     = true
  ignore_public_acls      = true
  restrict_public_buckets = true
}

# Delivery policy - the canonical AWS ALB-access-logs template: the
# logdelivery.elasticloadbalancing principal may PutObject (with the
# bucket-owner ACL header) under <prefix>/AWSLogs/<account>/* ONLY, scoped
# to this account by aws:ResourceAccount. The TLS-deny statement rides
# along (house posture; the logdelivery writer always uses TLS).
resource "aws_s3_bucket_policy" "alb_logs" {
  bucket = aws_s3_bucket.alb_logs.id

  policy = jsonencode({
    Version = "2012-10-17"
    Statement = [
      {
        Sid       = "ELBAccessLogsWrite"
        Effect    = "Allow"
        Principal = { Service = "logdelivery.elasticloadbalancing.amazonaws.com" }
        Action    = "s3:PutObject"
        Resource  = "${aws_s3_bucket.alb_logs.arn}/${local.alb_logs_prefix}/AWSLogs/${data.aws_caller_identity.current.account_id}/*"
        Condition = {
          StringEquals = {
            "aws:ResourceAccount" = data.aws_caller_identity.current.account_id
            "s3:x-amz-acl"        = "bucket-owner-full-control"
          }
        }
      },
      {
        Sid       = "DenyInsecureTransport"
        Effect    = "Deny"
        Principal = "*"
        Action    = "s3:*"
        Resource = [
          aws_s3_bucket.alb_logs.arn,
          "${aws_s3_bucket.alb_logs.arn}/*",
        ]
        Condition = {
          Bool = {
            "aws:SecureTransport" = "false"
          }
        }
      },
    ]
  })

  depends_on = [aws_s3_bucket_public_access_block.alb_logs]
}

resource "aws_s3_bucket_lifecycle_configuration" "alb_logs" {
  bucket = aws_s3_bucket.alb_logs.id

  rule {
    id     = "expire-access-logs"
    status = "Enabled"

    filter {
      prefix = local.alb_logs_prefix
    }

    expiration {
      days = var.alb_access_log_retention_days
    }
  }
}

# (3) The ALB (internet-facing, one node per public-subnet AZ).
resource "aws_lb" "app" {
  name               = "${local.name_prefix}-alb"
  internal           = false
  load_balancer_type = "application"
  security_groups    = [aws_security_group.alb.id]
  subnets            = aws_subnet.public[*].id

  # D1-5: the DNS name is load-bearing (the Hostinger `app` CNAME targets
  # it; a destroy+recreate changes it and forces a manual Hostinger edit).
  # Break-glass = flip var.alb_deletion_protection to false in tfvars and
  # apply BEFORE any destroy that must remove the ALB.
  enable_deletion_protection = var.alb_deletion_protection

  # Defense-in-depth against header-abuse clients (AWS recommended on).
  drop_invalid_header_fields = true

  # D1-3: SSE streams + long model pauses; the 60s default would cut them.
  idle_timeout = 3600

  # D1-1.
  access_logs {
    bucket  = aws_s3_bucket.alb_logs.id
    prefix  = local.alb_logs_prefix
    enabled = true
  }

  tags = merge(local.common_tags, {
    Name  = "${local.name_prefix}-alb"
    Phase = "D"
  })

  # Mirrors the cloudtrail depends_on: never create the ALB before the log
  # bucket's policy + public-access-block exist (log delivery is wired at
  # enablement time and permission mistakes there fail silently, later).
  depends_on = [
    aws_s3_bucket_policy.alb_logs,
    aws_s3_bucket_public_access_block.alb_logs,
  ]
}

# (4) front-api target group (D1-4). Target type ip = awsvpc/Fargate mode:
# D2's ECS service registers task ENI IPs here. Port 3000 is front-api's
# PORT default (front-api/server.ts:28) - D2's container port must stay
# aligned.
#
# HEALTH-CHECK CONTRACT (source: front-api/routes/healthz/{ready,startup}.ts
# - corrected in PR #82 review):
#   - The ALB probes the SHALLOW readiness route /api/healthz/ready, which
#     BY DESIGN checks NO dependencies: it returns 200 unless the process
#     is shutting down (then 503 - the drain signal). A DB/Redis blip must
#     NOT pull every target at once (the K8s-readiness philosophy the route
#     was written for); the ALB inherits it unchanged.
#   - The DEPENDENCY gate is /api/healthz/startup (Redis ping + SELECT 1,
#     2s timeout each). ECS has no K8s-style startup probe, so the D2
#     contract is: the ECS service pairs health_check_grace_period with the
#     ALB check below, and D2's deploy verification asserts /startup -> 200
#     before declaring the service live (dependency failures surface at
#     deploy time, not by flapping the ALB).
#   - DRAIN: on task stop, ECS deregisters the target; the app must flip
#     /ready to 503 by wiring SIGTERM -> markShuttingDown() in D2's
#     entrypoint (the K8s preStop HTTP hook has no ECS analog), and in-
#     flight SSE drains inside the 300s deregistration_delay below -
#     D2's container stop_timeout must stay <= it.
#
# Thresholds are generous for first deploy: 5 consecutive failures (150s at
# a 30s interval) before a target is pulled, and a 10s timeout so a slow
# first readiness probe (cold connection pools) does not count as a
# failure. healthy_threshold stays at the default 3 (90s of consecutive
# OKs) deliberately: raising it only delays admitting a healthy target -
# the first-deploy protection lives in the two knobs above.
# deregistration_delay stays at the 300s default: it is the SSE drain
# window (see DRAIN above).
resource "aws_lb_target_group" "front_api" {
  name        = "${local.name_prefix}-front-api"
  port        = 3000
  protocol    = "HTTP"
  target_type = "ip"
  vpc_id      = aws_vpc.main.id

  health_check {
    path                = "/api/healthz/ready"
    matcher             = "200"
    interval            = 30
    timeout             = 10
    healthy_threshold   = 3
    unhealthy_threshold = 5
  }

  tags = merge(local.common_tags, {
    Name  = "${local.name_prefix}-front-api-tg"
    Phase = "D"
  })
}

# (5) Listeners. 443 serves TLS 1.2+ on the ISSUED D1 cert (D1-2) and
# forwards EVERYTHING to front-api (the single ALB-facing service - path
# routing arrives only if a second HTTP service ever does). 80 exists
# solely to redirect; no target ever sees plaintext HTTP.
resource "aws_lb_listener" "https" {
  load_balancer_arn = aws_lb.app.arn
  port              = 443
  protocol          = "HTTPS"
  ssl_policy        = "ELBSecurityPolicy-TLS13-1-2-2021-06"

  # Taken THROUGH the validation resource (route53.tf) so a future cert
  # recreation can only reach listener creation AFTER ACM re-issues - the
  # apply waits for the operator to re-add the Hostinger validation CNAME
  # instead of failing here with "certificate not yet issued".
  certificate_arn = aws_acm_certificate_validation.app.certificate_arn

  default_action {
    type             = "forward"
    target_group_arn = aws_lb_target_group.front_api.arn
  }
}

# connectors.prossimatech.com webhook cert (2026-08-29, #112): served via
# SNI alongside the app-cert default. Separate cert by design - see
# aws_acm_certificate.connectors in route53.tf.
resource "aws_lb_listener_certificate" "connectors" {
  listener_arn    = aws_lb_listener.https.arn
  certificate_arn = aws_acm_certificate_validation.connectors.certificate_arn
}

resource "aws_lb_listener" "http_redirect" {
  load_balancer_arn = aws_lb.app.arn
  port              = 80
  protocol          = "HTTP"

  default_action {
    type = "redirect"

    redirect {
      port        = "443"
      protocol    = "HTTPS"
      status_code = "HTTP_301"
    }
  }
}

# (6) Route53 alias for the ALB INSIDE THE DORMANT ZONE: no resolver
# consults it today (Hostinger never delegated the subdomain); it exists so
# the zone is correct-by-construction. The LIVE path is the Hostinger CNAME.
# It does NOT go live automatically on a future full-domain transfer: the
# new parent zone must delegate app.prossimatech.com to this zone's
# nameservers FIRST (README Phase D1 "future full-domain transfer").
resource "aws_route53_record" "app_alias" {
  zone_id = aws_route53_zone.app.zone_id
  name    = aws_route53_zone.app.name
  type    = "A"

  alias {
    name                   = aws_lb.app.dns_name
    zone_id                = aws_lb.app.zone_id
    evaluate_target_health = true
  }
}

# Phase D1 outputs live in outputs.tf (single downstream contract, review
# finding GEN1 on PR #82) alongside the other phase sections.
