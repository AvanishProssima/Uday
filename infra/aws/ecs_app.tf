# ---------------------------------------------------------------------------
# Phase D2 - App services on ECS (issue #14): task definitions + services for
# core-api, oauth, connectors, front-api, front-workers on the C5 cluster.
#
# DECISIONS (operator-approved 2026-08-21):
#   D2-1 FIVE services. egress-proxy is deliberately NOT deployed here: its
#        policy store speaks GCS only (bearer-token auth at boot, no S3 mode
#        until the port), its image boots via `cargo run` from the dev Rust
#        image, and it needs TLS cert/key file mounts. E6 owns its AWS
#        deployment (canonical tickets doc; code verified 2026-08-21). LiteLLM
#        stays D5. Nothing in D2 carries GCP credentials.
#   D2-2 X86_64 runtime platform: build-aws.yml builds every ECR image as
#        linux/amd64 ONLY (unlike C5's arm64 Docker Hub temporal image).
#   D2-3 Secrets = Secrets Manager JSON shells populated OUT-OF-BAND by the
#        operator (scripts/populate_d2_secrets.sh). Terraform creates the
#        EMPTY secrets only - no aws_secretsmanager_secret_version - so zero
#        secret values ever enter TF state or plan text. ECS injects each key
#        via `valueFrom = "<arn>:<json-key>::"`. The C5 RDS-managed-secret
#        precedent does NOT transfer: no service composes DSNs from parts
#        (full postgresql:// / rediss:// URIs are the unit), the master secret
#        rotates every 7d while ECS resolves only at container start, and the
#        apps connect as prossima_app (operator-held), not postgres.
#   D2-4 Cloud Map private DNS is pulled FORWARD from D5 (stable
#        core-api/oauth/connectors/front-api names are boot prerequisites:
#        CORE_API/CONNECTORS_API/OAUTH_API are prod-fatal env vars and ENI
#        IPs move on every redeploy). D5's remainder = the LiteLLM service +
#        PREFERRED_LLM_HOST wiring. TEMPORAL_ADDRESS is NOT Cloud-Map'd: the
#        temporal ECS service is parked until PR #84 merges, so it stays a
#        tfvars-pinned task IP (README D2 documents the refresh runbook).
#   D2-5 DISABLE_API_KEY_CHECK=true on core + oauth for v1: the API_KEYS
#        contract is a file path to a JSON key list, which the ECS env cannot
#        satisfy without file mounts; both services are VPC + SG internal,
#        and the current GCP deploys run the same flag. D7/F own real keys.
#   D2-6 ONE shared app-task SG (hub) for all five services - the Phase C
#        files' documented "D2 tightens to the ECS task SG" step (02 in the
#        D2 ticket set).
#
# This section (ticket 01) carries the substrate: secrets, log groups,
# execution/task roles. Task definitions + services follow in tickets 03/04.
# ---------------------------------------------------------------------------

# (1) Secrets Manager shells. FOUR secrets, one per service family (front-api
# and front-workers SHARE the front secret - same app env). The JSON key
# schema is the contract with both the populate script and the task-def
# `secrets` blocks: keys are env var names, wired verbatim. The operator
# populates values once via scripts/populate_d2_secrets.sh (never printed,
# never in TF); tasks fail LOUDLY at secret resolution until then - the
# intended bootstrap gate, not an error.
locals {
  d2_secrets = {
    front = {
      name = "${local.name_prefix}-secret-front"
      # JSON keys (populate script is the source of truth; kept in sync):
      #   DB DSNs x6 (front/connectors/core primaries + read replicas)
      #   REDIS_URI, REDIS_CACHE_URI (full rediss:// URIs)
      #   ELASTICSEARCH_PASSWORD
      #   NEXT_PUBLIC_DUST_API_URL, NEXT_PUBLIC_DUST_APP_URL,
      #   NEXT_PUBLIC_DUST_STATIC_WEBSITE_URL
      #   WORKOS_API_KEY, WORKOS_CLIENT_ID, WORKOS_ISSUER_URL,
      #   WORKOS_AUTHKIT_DOMAIN, WORKOS_ENVIRONMENT_ID, WORKOS_API_HOSTNAME,
      #   WORKOS_COOKIE_PASSWORD
      #   DUST_CONNECTORS_SECRET, DUST_CONNECTORS_WEBHOOKS_SECRET
      #   E2B_API_KEY, E2B_DOMAIN (opt)
      #   DUST_MANAGED_DEEPSEEK_API_KEY,
      #   DUST_MANAGED_LITELLM_API_KEY (opt, D5 lights it up)
      #   VIZ_JWT_SECRET, DUST_SANDBOX_JWT_SECRET,
      #   DUST_DEVELOPERS_SECRETS_SECRET, DUST_MCP_SERVER_CREDENTIALS_SECRET,
      #   DUST_INVITE_TOKEN_SECRET (opt)
      #   SENDGRID_API_KEY, STRIPE_SECRET_KEY, NOVU_SECRET_KEY (opt)
    }
    core = {
      name = "${local.name_prefix}-secret-core"
      # CORE_DATABASE_URI, ELASTICSEARCH_PASSWORD,
      # QDRANT_CLUSTER_0_API_KEY, REDIS_URI
    }
    oauth = {
      name = "${local.name_prefix}-secret-oauth"
      # OAUTH_DATABASE_URI, OAUTH_ENCRYPTION_KEY, REDIS_URI,
      # + every OAUTH_*_SECRET provider key present in .env (lazy-unwrapped
      # per provider; wiring them all avoids a later panic)
    }
    connectors = {
      name = "${local.name_prefix}-secret-connectors"
      # CONNECTORS_DATABASE_URI (+ READ_REPLICA opt), REDIS_URI,
      # REDIS_CACHE_URI, DUST_CONNECTORS_SECRET,
      # DUST_CONNECTORS_WEBHOOKS_SECRET, FIRECRAWL_API_KEY (opt),
      # GITHUB_WEBHOOK_SECRET (opt), INTERCOM_CLIENT_SECRET (opt),
      # DUST_APP_URL (public app URL)
    }
  }
}

resource "aws_secretsmanager_secret" "d2" {
  for_each = local.d2_secrets

  name = local.d2_secrets[each.key].name

  description = "D2 runtime env (JSON, operator-populated via scripts/populate_d2_secrets.sh; keys = env var names) for the ${each.key} service family. Never versioned in Terraform."

  tags = merge(local.common_tags, {
    Name  = local.d2_secrets[each.key].name
    Phase = "D"
  })
}

# (2) CloudWatch log groups - one per service family + one per image variant
# (front-api and front-workers are distinct images/task defs), 30d retention
# matching the C5 posture. Created HERE so the execution-role log grants in
# (4) can reference them.
locals {
  d2_services = {
    core          = { log_group = "/aws/ecs/${local.name_prefix}-core" }
    oauth         = { log_group = "/aws/ecs/${local.name_prefix}-oauth" }
    connectors    = { log_group = "/aws/ecs/${local.name_prefix}-connectors" }
    front-api     = { log_group = "/aws/ecs/${local.name_prefix}-front-api" }
    front-workers = { log_group = "/aws/ecs/${local.name_prefix}-front-workers" }
  }
}

resource "aws_cloudwatch_log_group" "d2" {
  for_each = local.d2_services

  name              = each.value.log_group
  retention_in_days = 30

  tags = merge(local.common_tags, {
    Name  = "${local.name_prefix}-${each.key}-logs"
    Phase = "D"
  })
}

# (3) Task roles (what the CONTAINER may do at runtime - not what ECS may do
# on its behalf; that is the execution role in (4)). Only front (S3 buckets,
# C6 policy) and connectors (2 buckets, D0 policy) need AWS API access; core
# and oauth run with no task role (their task defs set task_role_arn = null).
resource "aws_iam_role" "d2_front_task" {
  name               = "${local.name_prefix}-front-task-role"
  assume_role_policy = data.aws_iam_policy_document.ecs_tasks_assume.json

  tags = merge(local.common_tags, {
    Name  = "${local.name_prefix}-front-task-role"
    Phase = "D"
  })
}

resource "aws_iam_role_policy_attachment" "d2_front_task_s3" {
  # The C6 bucket policy (s3.tf) - scoped to the 8 front app buckets,
  # read-only on egress-policy. Created in C6 precisely for this attach.
  role       = aws_iam_role.d2_front_task.name
  policy_arn = aws_iam_policy.front_task_s3.arn
}

resource "aws_iam_role" "d2_connectors_task" {
  name               = "${local.name_prefix}-connectors-task-role"
  assume_role_policy = data.aws_iam_policy_document.ecs_tasks_assume.json

  tags = merge(local.common_tags, {
    Name  = "${local.name_prefix}-connectors-task-role"
    Phase = "D"
  })
}

resource "aws_iam_role_policy_attachment" "d2_connectors_task_s3" {
  # The D0 policy (s3.tf) - scoped to the 2 connectors buckets.
  role       = aws_iam_role.d2_connectors_task.name
  policy_arn = aws_iam_policy.connectors_task_s3.arn
}

# (4) Execution roles: exactly what ECS needs to start each family's tasks -
# pull the family's image(s) from ECR, write the family's logs, read the
# family's ONE secret. The C5 scoping lesson ( incident 2026-08-20): every
# grant names exact ARNs; the only *-scoped action is
# ecr:GetAuthorizationToken, which is a global (no-resource) API.
locals {
  # family -> { images, log_groups, secret }
  d2_execution = {
    front = {
      images     = ["dust/front-api", "dust/front-workers"]
      log_groups = ["/aws/ecs/${local.name_prefix}-front-api", "/aws/ecs/${local.name_prefix}-front-workers"]
      secret     = "front"
    }
    core       = { images = ["dust/core"], log_groups = ["/aws/ecs/${local.name_prefix}-core"], secret = "core" }
    oauth      = { images = ["dust/oauth"], log_groups = ["/aws/ecs/${local.name_prefix}-oauth"], secret = "oauth" }
    connectors = { images = ["dust/connectors"], log_groups = ["/aws/ecs/${local.name_prefix}-connectors"], secret = "connectors" }
  }
}

resource "aws_iam_role" "d2_execution" {
  for_each = local.d2_execution

  name               = "${local.name_prefix}-${each.key}-task-execution"
  assume_role_policy = data.aws_iam_policy_document.ecs_tasks_assume.json

  tags = merge(local.common_tags, {
    Name  = "${local.name_prefix}-${each.key}-task-execution"
    Phase = "D"
  })
}

resource "aws_iam_role_policy" "d2_execution" {
  for_each = local.d2_execution

  name = "${local.name_prefix}-${each.key}-task-execution"
  role = aws_iam_role.d2_execution[each.key].id

  policy = jsonencode({
    Version = "2012-10-17"
    Statement = [
      {
        Sid    = "PullOwnImages"
        Effect = "Allow"
        Action = [
          "ecr:BatchGetImage",
          "ecr:GetDownloadUrlForLayer",
        ]
        Resource = [for repo in each.value.images : aws_ecr_repository.main[repo].arn]
      },
      {
        # Global API - no resource ARN exists for the authorization exchange.
        Sid      = "EcrAuth"
        Effect   = "Allow"
        Action   = ["ecr:GetAuthorizationToken"]
        Resource = "*"
      },
      {
        Sid    = "WriteOwnLogs"
        Effect = "Allow"
        Action = [
          "logs:CreateLogStream",
          "logs:PutLogEvents",
        ]
        Resource = [for lg in each.value.log_groups : "arn:aws:logs:${var.region}:${data.aws_caller_identity.current.account_id}:log-group:${lg}:*"]
      },
      {
        # Scoped to the family's ONE secret (C5 lesson: bare ARN + :* covers
        # the ARN itself and its versions; never secretsmanager:*).
        Sid      = "ReadOwnSecret"
        Effect   = "Allow"
        Action   = ["secretsmanager:GetSecretValue"]
        Resource = [aws_secretsmanager_secret.d2[each.value.secret].arn, "${aws_secretsmanager_secret.d2[each.value.secret].arn}:*"]
      },
    ]
  })
}
