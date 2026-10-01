# ---------------------------------------------------------------------------
# Phase E6 (#26) — the egress-proxy 7th service: public NLB (ACM-terminated
# TLS) in front of a Fargate task running dust/egress-proxy.
#
# TOPOLOGY (the approved design): sandbox forwarders connect by RESOLVED IP
# to `sandbox-egress.prossimatech.com` -> the per-AZ Elastic IPs on the
# internet-facing NETWORK LB (static IPs are the allowlist contract — an ALB
# cannot satisfy it) -> TLS listener :4443 terminates with the ACM cert (the
# proxy runs EGRESS_PROXY_TLS_MODE=nlb-terminated: plaintext behind the NLB,
# gated by the task SG — see TRAFFIC RULES) -> the task's proxy listener.
# The NLB's target-group health check probes the SUBSTANTIVE /ready (S3
# credential resolution, D3 #15) on the separate health port 8080; ECS
# liveness probes /healthz on the same port.
#
# TRAFFIC RULES (the SHIPPED shape — the SG-on-NLB draft failed its health
# checks live, see the aws_lb note below):
#   - The NLB carries NO security group (deliberate — the note on
#     aws_lb.egress_nlb): :4443 is reachable from anywhere via the two
#     static EIPs (E2B's sandbox egress IPs are the E2B platform's NATs —
#     not enumerable; the JWT handshake + per-domain policy ARE the
#     application guards, as on the GCP proxy).
#   - The task keeps the shared d2_app_task SG; its egress-proxy ingress is
#     inline in ecs_app.tf (the shared SG resource stays family-agnostic):
#     :4443/:8080 from the NLB NODES ONLY — an SG-less NLB sources backend
#     traffic and health checks from the nodes' own IPs, admitted by the
#     public subnets' CIDRs — plus :8080 self (front families' best-effort
#     /invalidate-policy POSTs over Cloud Map).
#
# POLICY FLOW (the corrected direction, #26): front WRITES policy objects to
# the C6 egress-policy bucket (egress_policy.ts, STORAGE_BACKEND=s3); the
# proxy READS them with the task role below. The front task role's widened
# statement lives in s3.tf (EgressPolicyAccess); THIS role carries the read
# leg + kms:Decrypt (SSE-KMS GetObject decrypts with the foundation CMK).
#
# THE FLIP (landed 2026-09-30): the front families set
# EGRESS_PROXY_HOST=<hostname> and DROPPED DISABLE_SANDBOX_TOOLS in ONE
# apply + roll, after the acceptance battery proved the stack (the dated
# note lives on the front task defs in ecs_app.tf). GCP proxies stay
# untouched until the post-soak cut.
#
# ROLLBACK of the flip: re-add DISABLE_SANDBOX_TOOLS + unset
# EGRESS_PROXY_HOST in one apply + re-roll (traffic returns to the GCP
# proxies, whose DNS/allowlist entries are untouched).
# ---------------------------------------------------------------------------

locals {
  # The AWS egress hostname (approved design (a)): a parent-zone name on
  # prossimatech.com — Hostinger serves parent-zone names (the #112 rule:
  # app.* names are masked by their website-zone cut); the A-records (one
  # per NLB node) + the ACM validation CNAME are the operator's Hostinger
  # leg (outputs below carry the exact records; the app/connectors cert
  # precedents).
  egress_hostname = "sandbox-egress.${local.app_domain}"
}

# (1) Elastic IPs — one per NLB node (subnet_mapping below), attached at
# NLB creation. The ADDRESSES ARE CONTRACT: they are pinned into
# front/lib/api/sandbox/image/types.ts PROXY_ONLY_NETWORK_POLICY (pinned
# 2026-09-30, before the flip) because the sandbox forwarder connects
# by resolved IP. EIPs are free while ATTACHED — the unattached-EIP cost
# finding from the 2026-09 cost audit does not apply to these.
#
# TWO nodes, not az_count=3: the account's EIP quota is 8 and 6 are already
# allocated (3 NAT gateways + 3 in use), leaving room for exactly 2 — found
# live at the first E6 apply (AddressLimitExceeded). With desired_count=1
# the third node adds nothing today; revisit at the post-soak review (a
# quota bump or an EIP retirement elsewhere restores the 3-AZ spread — one
# number here plus the allowlist/DNS pin).
resource "aws_eip" "egress" {
  count  = 2
  domain = "vpc"

  tags = merge(local.common_tags, {
    Name  = "${local.name_prefix}-egress-nlb-${count.index}"
    Phase = "E"
  })
}

# (2) NO NLB security group - see the note on aws_lb.egress_nlb below.

# (3) Task-side ingress for the egress-proxy lives INLINE in the shared
# d2_app_task SG (ecs_app.tf) — inline is the house pattern. The SG-less
# NLB's backend traffic and health checks source from the nodes' private
# IPs, admitted by the public subnets' CIDRs; front's invalidation POSTs
# ride the SG self path like every inter-service call.

# (4) The NLB: ONE balancer, one node per mapped public subnet, each node
# carrying its AZ's EIP (the addresses are the allowlist contract).
resource "aws_lb" "egress_nlb" {
  name               = "${local.name_prefix}-egress-nlb"
  load_balancer_type = "network"
  internal           = false
  # Explicit EMPTY (not omitted): omitting the attribute would leave the
  # live SG attachment unmanaged-and-attached; [] forces the detach.
  security_groups = []
  # NO security group on this NLB, deliberately: SG-associated NLBs' health
  # checks to ip targets failed EVERY L4 check live (2026-09-30 - TCP:4443,
  # /healthz:8080 and /ready:8080 all FailedHealthChecks while the same
  # endpoints answered 200/SYN-ACK from an in-VPC task source, with the task
  # SG admitting both the NLB SG and the full VPC CIDR at the time). The
  # SG-less shape sources health checks from the nodes' private IPs, which
  # the task SG admits by public-subnet CIDR (ecs_app.tf). The real guard
  # was ALWAYS the task SG - this SG's only ingress was 4443-from-anywhere,
  # i.e. no protection at all.

  dynamic "subnet_mapping" {
    for_each = aws_eip.egress
    content {
      subnet_id     = aws_subnet.public[tonumber(subnet_mapping.key)].id
      allocation_id = subnet_mapping.value.id
    }
  }

  # With a single-task service, the node in the task's AZ is the only one
  # with an in-AZ target (cross-zone is OFF by default on NLBs) - found live
  # at the E6 battery: connections through the OTHER node accepted then
  # closed, i.e. every other DNS answer was dead. Cross-zone routes both
  # nodes to the one healthy target.
  enable_cross_zone_load_balancing = true

  tags = merge(local.common_tags, {
    Name  = "${local.name_prefix}-egress-nlb"
    Phase = "E"
  })
}

# (5) Target group: ip targets on the proxy port; the health check is the
# SUBSTANTIVE /ready on the health port (a broken task-role credential path
# must pull the target — a proxy that cannot read the policy bucket fails
# every lookup closed).
resource "aws_lb_target_group" "egress_proxy" {
  name        = "${local.name_prefix}-egress"
  port        = 4443
  protocol    = "TCP"
  target_type = "ip"
  vpc_id      = aws_vpc.main.id

  health_check {
    protocol            = "HTTP"
    port                = "8080"
    path                = "/ready"
    interval            = 30
    timeout             = 5
    healthy_threshold   = 2
    unhealthy_threshold = 3
    matcher             = "200"
  }

  tags = merge(local.common_tags, {
    Name  = "${local.name_prefix}-egress"
    Phase = "E"
  })
}

# (6) The ACM certificate for the egress hostname (mirror of the app /
# connectors certs in route53.tf: DNS validation, the CNAME is an operator
# Hostinger leg, create_before_destroy). SEPARATE from the app cert on
# purpose — SAN-adding to a Hostinger-served cert re-runs validation whose
# records the panel no longer serves (the #112 trap).
resource "aws_acm_certificate" "egress" {
  domain_name       = local.egress_hostname
  validation_method = "DNS"

  tags = merge(local.common_tags, {
    Name  = "${local.name_prefix}-egress-cert"
    Phase = "E"
  })

  lifecycle {
    create_before_destroy = true
  }
}

# Validation resource: the apply WAITS (10m) for the operator's Hostinger
# CNAME instead of letting the listener come up against a pending cert
# (route53.tf precedent — re-run the apply once the record is in place;
# the cert itself lands PENDING in the first apply and its DVO output
# carries the exact record).
resource "aws_acm_certificate_validation" "egress" {
  certificate_arn         = aws_acm_certificate.egress.arn
  validation_record_fqdns = [for dvo in aws_acm_certificate.egress.domain_validation_options : dvo.resource_record_name]

  timeouts {
    create = "10m"
  }
}

resource "aws_lb_listener" "egress_tls" {
  load_balancer_arn = aws_lb.egress_nlb.arn
  port              = 4443
  protocol          = "TLS"
  # Pinned (explicit over implicit) to the same policy the ALB's 443
  # listener pins — the NLB TLS default happens to match it today.
  ssl_policy      = "ELBSecurityPolicy-TLS13-1-2-2021-06"
  certificate_arn = aws_acm_certificate_validation.egress.certificate_arn
  # Default 350s would cut idle forwarder tunnels mid-exec; 4000s matches
  # the ALB's 3600 posture (D1-3: long streams + model pauses).
  tcp_idle_timeout_seconds = 4000

  default_action {
    type             = "forward"
    target_group_arn = aws_lb_target_group.egress_proxy.arn
  }

  tags = merge(local.common_tags, {
    Name  = "${local.name_prefix}-egress-tls-listener"
    Phase = "E"
  })
}

# (7) The task role: the policy READER. Exact ARNs, the C5 scoping lesson.
resource "aws_iam_role" "egress_proxy_task" {
  name               = "${local.name_prefix}-egress-proxy-task-role"
  assume_role_policy = data.aws_iam_policy_document.ecs_tasks_assume.json

  tags = merge(local.common_tags, {
    Name  = "${local.name_prefix}-egress-proxy-task-role"
    Phase = "E"
  })
}

resource "aws_iam_role_policy" "egress_proxy_task" {
  name = "${local.name_prefix}-egress-proxy-task"
  role = aws_iam_role.egress_proxy_task.id

  policy = jsonencode({
    Version = "2012-10-17"
    Statement = [
      {
        # Read-only, exactly what the provider does: GetObject on the
        # policy objects (+ versioned reads for parity with the storage
        # backend's list shapes; ListBucket for enumeration-free miss
        # classification). This is the READ leg of the corrected flow —
        # front's WRITE leg is s3.tf's EgressPolicyAccess.
        Sid    = "EgressPolicyRead"
        Effect = "Allow"
        Action = [
          "s3:GetObject",
          "s3:GetObjectVersion",
          "s3:ListBucket",
          "s3:GetBucketLocation",
        ]
        Resource = [
          aws_s3_bucket.app["egress-policy"].arn,
          "${aws_s3_bucket.app["egress-policy"].arn}/*",
        ]
      },
      {
        # The bucket is SSE-KMS with the foundation CMK: every GetObject
        # decrypts with it (no GenerateDataKey needed — this role never
        # writes). Same posture as the front task role's KMS statement.
        Sid      = "FoundationKmsForSseS3Read"
        Effect   = "Allow"
        Action   = ["kms:Decrypt"]
        Resource = [aws_kms_key.foundation.arn]
      },
    ]
  })
}

# (8) Task def + service (the web-session shape: 256/512, FireLens router,
# Cloud Map registration). The proxy serves PLAINTEXT (nlb-terminated mode —
# config.rs refuses cert material under it), reachable only as the task SG
# admits it: :4443/:8080 from the NLB nodes' public-subnet CIDRs + :8080
# self (ecs_app.tf).
resource "aws_ecs_task_definition" "egress_proxy" {
  family                   = "${local.name_prefix}-egress-proxy"
  requires_compatibilities = ["FARGATE"]
  network_mode             = "awsvpc"

  cpu    = 256
  memory = 512

  execution_role_arn = aws_iam_role.d2_execution["egress-proxy"].arn
  task_role_arn      = aws_iam_role.egress_proxy_task.arn

  runtime_platform {
    operating_system_family = "LINUX"
    cpu_architecture        = "X86_64"
  }

  container_definitions = jsonencode([
    {
      name      = "egress-proxy"
      image     = "${local.ecr_registry}/dust/egress-proxy:latest"
      essential = true

      portMappings = [
        {
          containerPort = 4443
          hostPort      = 4443
          protocol      = "tcp"
        },
        {
          containerPort = 8080
          hostPort      = 8080
          protocol      = "tcp"
        },
      ]

      # ECS liveness only: a TCP connect to the health port. /dev/tcp is a
      # BASH feature — CMD-SHELL runs /bin/sh (dash on Debian), which has no
      # /dev/tcp, and the shell-string form failed EVERY task live
      # (2026-09-30: "Task failed container health checks" replacement loop,
      # which starved the TG of stable targets). Invoke bash explicitly.
      # The SUBSTANTIVE check is the TG's /ready above.
      healthCheck = {
        command     = ["CMD", "bash", "-c", "exec 3<>/dev/tcp/127.0.0.1/8080"]
        interval    = 30
        timeout     = 5
        retries     = 3
        startPeriod = 30
      }

      environment = [
        { name = "EGRESS_PROXY_LISTEN_ADDR", value = "0.0.0.0:4443" },
        { name = "EGRESS_PROXY_HEALTH_ADDR", value = "0.0.0.0:8080" },
        # The NLB's ACM cert terminates TLS; config.rs refuses cert material
        # under this mode (loud plaintext warning at boot; the task SG gates
        # the plaintext port).
        { name = "EGRESS_PROXY_TLS_MODE", value = "nlb-terminated" },
        # Deliberate region (not ambient): the bucket's region — the task
        # runs in it too, but an explicit value keeps the provider from
        # guessing (the E5 restore ?region= lesson).
        { name = "EGRESS_PROXY_AWS_REGION", value = var.region },
        { name = "EGRESS_PROXY_POLICY_BUCKET", value = aws_s3_bucket.app["egress-policy"].id },
        # The JWT/policy cache window. 60s default; the /invalidate-policy
        # path (front POSTs via Cloud Map) makes policy writes visible
        # within seconds regardless.
      ]

      secrets = [
        { name = "EGRESS_PROXY_JWT_SECRET", valueFrom = "${aws_secretsmanager_secret.d2["egress-proxy"].arn}:EGRESS_PROXY_JWT_SECRET::" },
      ]

      # Explicit empties - the ECS API returns these normalized fields on
      # every register (#128).
      mountPoints    = []
      systemControls = []
      volumesFrom    = []

      logConfiguration = local.datadog_firelens_log["egress-proxy"]
    },
    local.datadog_log_router["egress-proxy"],
  ])

  tags = merge(local.common_tags, {
    Name  = "${local.name_prefix}-egress-proxy"
    Phase = "E"
  })
}

resource "aws_ecs_service" "egress_proxy" {
  name            = "${local.name_prefix}-egress-proxy"
  cluster         = aws_ecs_cluster.main.id
  task_definition = aws_ecs_task_definition.egress_proxy.arn
  desired_count   = 1

  launch_type = "FARGATE"

  # The TG /ready probe (2s-timeout S3 credential resolution) must not judge
  # a task before it has booted: without a grace period ECS replaced the
  # first task at registration time (found live, 2026-09-30). 120s is the
  # house value on both front services.
  health_check_grace_period_seconds = 120

  network_configuration {
    subnets          = aws_subnet.private[*].id
    security_groups  = [aws_security_group.d2_app_task.id]
    assign_public_ip = false
  }

  load_balancer {
    target_group_arn = aws_lb_target_group.egress_proxy.arn
    container_name   = "egress-proxy"
    container_port   = 4443
  }

  # Internal reach: front's /invalidate-policy POSTs hit the Cloud Map name.
  service_registries {
    registry_arn = aws_service_discovery_service.d2["egress-proxy"].arn
  }

  # SOAK NOTE (recorded, deliberate): desired_count=1 pins the service to ONE
  # AZ — an AZ outage takes sandbox egress down with it (the two GCP proxies
  # are one-per-region, a similar posture). Scaling the task to one per node
  # is one number (the TG already spreads across the NLB nodes); scaling the
  # NLB itself to a third node rides the EIP-quota note in (1). Revisit both
  # at the post-soak review with the cost ticket (#266-#277) in hand.

  # The listener MUST exist before CreateService: ECS rejects a service
  # whose target group has no attached listener (found live at the first
  # E6 apply). The role policy is the execution-side prerequisite.
  depends_on = [
    aws_iam_role_policy.d2_execution["egress-proxy"],
    aws_lb_listener.egress_tls,
  ]

  tags = merge(local.common_tags, {
    Name  = "${local.name_prefix}-egress-proxy"
    Phase = "E"
  })
}

# (9) Operator-leg outputs: the exact Hostinger DNS records. The validation
# CNAME must exist BEFORE the validation/listener apply passes (route53.tf
# precedent); the 2 A-records publish the hostname and complete the stack.
output "egress_hostname" {
  description = "E6: the AWS egress hostname (front EGRESS_PROXY_HOST at the flip; Hostinger A-records below)."
  value       = local.egress_hostname
}

output "egress_validation_cname" {
  description = "E6: the ACM validation record the operator adds at Hostinger (name + value), before the validation/listener apply."
  value = {
    name  = [for dvo in aws_acm_certificate.egress.domain_validation_options : dvo.resource_record_name][0]
    value = [for dvo in aws_acm_certificate.egress.domain_validation_options : dvo.resource_record_value][0]
  }
}

output "egress_a_records" {
  description = "E6: the A-record values (the NLB EIPs, one per node) for sandbox-egress.prossimatech.com at Hostinger. THE ALLOWLIST CONTRACT: pin these as /32s into front/lib/api/sandbox/image/types.ts before the flip."
  value       = [for eip in aws_eip.egress : eip.public_ip]
}

output "egress_nlb_dns_name" {
  description = "E6: the NLB DNS name (direct probes before DNS cut over; diagnostics after)."
  value       = aws_lb.egress_nlb.dns_name
}
