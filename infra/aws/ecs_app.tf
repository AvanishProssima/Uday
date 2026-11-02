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
#   D2-7 OAUTH provider client secrets are NOT wired: ECS secrets blocks
#        are static and the per-provider set is dynamic (include-if-present
#        would create referenced-but-absent keys = task start failures).
#        Enabling a provider = populate-script key + task-def secrets entry.
#
# No prevent_destroy anywhere in D2 (deliberate): stateless services and
# EMPTY secret shells - nothing irreproducible. See README Phase D2
# "Teardown" for the recovery-window note on populated secret values.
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
      # JSON keys (populate script is the source of truth; the BINDING half
      # is machine-checked by scripts/check_d2_secret_contract.sh = these
      # comment lists describe but do not enforce). EXACTLY the keys the
      # front task-def `secrets` blocks reference - referenced-but-absent
      # keys fail the task at start:
      #   DB DSNs x6 (front/connectors/core primaries + read replicas)
      #   REDIS_URI, REDIS_CACHE_URI (full rediss:// URIs)
      #   ELASTICSEARCH_PASSWORD
      #   WORKOS_API_KEY, WORKOS_CLIENT_ID, WORKOS_ISSUER_URL,
      #   WORKOS_AUTHKIT_DOMAIN, WORKOS_ENVIRONMENT_ID, WORKOS_COOKIE_PASSWORD,
      #   WORKOS_WEBHOOK_SECRET, WORKOS_WEBHOOK_SIGNING_SECRET,
      #   WORKOS_ACTION_SECRET, WORKOS_ACTION_SIGNING_SECRET
      #   DUST_CONNECTORS_SECRET, DUST_CONNECTORS_WEBHOOKS_SECRET
      #   E2B_API_KEY, DUST_MANAGED_DEEPSEEK_API_KEY, NOVU_SECRET_KEY,
      #   DUST_DEVELOPERS_SECRETS_SECRET, DUST_MCP_SERVER_CREDENTIALS_SECRET,
      #   DUST_INVITE_TOKEN_SECRET (KEEP - elected 2026-08-26, #108)
      #   DUST_MANAGED_LITELLM_API_KEY (D5 #17: the Dust-side LiteLLM proxy
      #   master key - same value as the litellm family's LITELLM_MASTER_KEY;
      #   wired into the task-def secrets blocks with the D5 endpoint
      #   registration).
      #   OAUTH_GOOGLE_DRIVE_CLIENT_ID (Google Drive authorize URL - public
      #   value, but PAIRED with the oauth family's Drive client secret: the
      #   one gdrive operator file feeds BOTH families, so the authorize-URL
      #   /token-exchange pair cannot diverge on client recreation).
      #   DUST_MANAGED_BROWSERLESS_API_KEY (#182: webbrowser's browser-based
      #   browse provider - default when present; the REAL token must be
      #   populated first, a stand-in 401s every browse).
      #   SENDGRID_API_KEY (2026-09-15: transactional email went live -
      #   now REQUIRED + referenced by the front secrets blocks, with the
      #   three SENDGRID_*_TEMPLATE_ID plain env entries in
      #   d2_front_common_env; source: .env.aws-prod-d2.local).
      #   RAZORPAY_KEY_ID + RAZORPAY_KEY_SECRET + RAZORPAY_WEBHOOK_SECRET
      #   (spec #333: prepaid credit packs on Razorpay - REQUIRED +
      #   referenced by the front secrets blocks; the Stripe pair is gone
      #   with the Stripe rail).
      # (Optional keys the script may also carry - unreferenced, inert until
      # a task-def secrets entry exists: E2B_DOMAIN,
      # VIZ_JWT_SECRET, DUST_SANDBOX_JWT_SECRET.
      # WORKOS_API_HOSTNAME and
      # WORKOS_SESSION_COOKIE_DOMAIN are PLAIN task-def env, not secret
      # payload - see d2_front_common_env.)
    }
    core = {
      name = "${local.name_prefix}-secret-core"
      # CORE_DATABASE_URI, ELASTICSEARCH_PASSWORD,
      # QDRANT_CLUSTER_0_API_KEY, REDIS_URI
    }
    oauth = {
      name = "${local.name_prefix}-secret-oauth"
      # OAUTH_DATABASE_URI, OAUTH_ENCRYPTION_KEY, REDIS_URI +
      # OAUTH_GITHUB_APP_CLIENT_ID / OAUTH_GITHUB_APP_PRIVATE_KEY (GitHub App,
      # the first wired provider - 2026-09-07) +
      # OAUTH_GITHUB_APP_PLATFORM_ACTIONS_CLIENT_ID /
      # OAUTH_GITHUB_APP_PLATFORM_ACTIONS_PRIVATE_KEY (the write-tools
      # GitHub App, same day) + OAUTH_GOOGLE_DRIVE_CLIENT_ID /
      # OAUTH_GOOGLE_DRIVE_CLIENT_SECRET (Google Drive, 2026-09-08 - the
      # client id ALSO rides the front family: the one gdrive operator
      # file feeds both, so the authorize/token pair cannot diverge).
      # Other providers follow the same enabling
      # pattern: add the key to the populate script's oauth family AND a
      # task-def secrets entry (ECS secrets blocks are static, so a provider
      # is wired one at a time, never a dynamic set).
    }
    connectors = {
      name = "${local.name_prefix}-secret-connectors"
      # CONNECTORS_DATABASE_URI, CONNECTORS_DATABASE_READ_REPLICA_URI,
      # REDIS_URI, REDIS_CACHE_URI, DUST_CONNECTORS_SECRET,
      # DUST_CONNECTORS_WEBHOOKS_SECRET, GITHUB_WEBHOOK_SECRET
      # (optional, unreferenced: FIRECRAWL_API_KEY, INTERCOM_CLIENT_SECRET)
    }
    # D5 (#17): the LiteLLM proxy's OWN single-key secret. Same shell/no-
    # version contract; populated by the same script run as the front
    # family's DUST_MANAGED_LITELLM_API_KEY (ONE operator-held source value
    # in .env.aws-prod-d2.local feeds both payload keys - the proxy's master
    # key IS the Dust-side managed key by design).
    litellm = {
      name = "${local.name_prefix}-secret-litellm"
      # LITELLM_MASTER_KEY
    }
    # Web-session sidecar (#203/#205 as amended): ONE key - the SAME
    # Browserless token value as the front family's
    # DUST_MANAGED_BROWSERLESS_API_KEY (one operator-held source value in
    # .env.aws-prod-d2.local feeds both payload keys, the LITELLM_MASTER_KEY
    # precedent - rotation stays single-point).
    web-session = {
      name = "${local.name_prefix}-secret-web-session"
      # BROWSERLESS_API_KEY only - the login relay's registered mobile is
      # NOT here: it is per-call caller data (the agent asks the user), never
      # deployment config.
    }
    # D8: the shared Datadog API key - ONE secret read by EVERY service
    # family's log_router (fluent-bit resolves ${DD_API_KEY} placeholders in
    # awsfirelens options) and by the datadog-agent sidecars + the front
    # app containers' tracer activation. Same shell/no-version contract;
    # populated from the SAME DD_API_KEY source value as the temporal
    # family's secret (temporal.tf keeps its own - it predates this one;
    # rotation updates BOTH via one populate run).
    datadog = {
      name = "${local.name_prefix}-secret-datadog"
      # DD_API_KEY
    }
    # DBM (spec #283): the datadog DB monitoring user's passwords, ONE key
    # per RDS instance (app primary + temporal). Deliberately NOT keys on
    # the shared `datadog` secret above: that payload is read by EVERY
    # family's log_router execution role, so a DB password there would hand
    # DB credentials to every family. This secret is read only by the
    # dedicated datadog-agent monitoring task (T6); the keys are OPTIONAL in
    # the populate script until that task-def secrets block lands (the
    # contract test enforces REQUIRED-ness from that point).
    datadog-db = {
      name = "${local.name_prefix}-secret-datadog-db"
      # DATADOG_DB_APP_PASSWORD, DATADOG_DB_TEMPORAL_PASSWORD
    }
    # E6 (#26): the egress proxy's ONE app secret - the SAME source value as
    # the front family's EGRESS_PROXY_JWT_SECRET (one operator-held value in
    # .env.aws-prod-d2.local feeds both payload keys, the
    # DUST_MANAGED_BROWSERLESS_API_KEY precedent): front mints the sandbox
    # egress JWTs, the proxy validates them, and the pair cannot diverge.
    egress-proxy = {
      name = "${local.name_prefix}-secret-egress-proxy"
      # EGRESS_PROXY_JWT_SECRET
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
    core       = { log_group = "/aws/ecs/${local.name_prefix}-core" }
    oauth      = { log_group = "/aws/ecs/${local.name_prefix}-oauth" }
    connectors = { log_group = "/aws/ecs/${local.name_prefix}-connectors" }
    # Worker variant of the connectors image (#90) - one group per task def,
    # like front-api/front-workers.
    connectors-workers = { log_group = "/aws/ecs/${local.name_prefix}-connectors-workers" }
    tika               = { log_group = "/aws/ecs/${local.name_prefix}-tika" }
    litellm            = { log_group = "/aws/ecs/${local.name_prefix}-litellm" }
    web-session        = { log_group = "/aws/ecs/${local.name_prefix}-web-session" }
    # E6 (#26): the 7th service (sandbox egress proxy) - same FireLens shape
    # as every family (the datadog_firelens_log/datadog_log_router maps below
    # derive from this local).
    egress-proxy  = { log_group = "/aws/ecs/${local.name_prefix}-egress-proxy" }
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

# E1 (#21): the SANDBOX STORAGE MOUNT role - assumed by the front task role
# (STS AssumeRole with an inline session policy built host-side by
# front/lib/api/sandbox/s3/token.ts) to mint per-mount, prefix-scoped sessions
# for sandbox S3 mounts. Deliberately a SEPARATE role, not an existing admin
# role: AWS evaluates the inline session policy in INTERSECTION with this
# role's identity policy, so this policy IS the blast-radius floor. Any gap in
# a session policy then exposes at most private-uploads-wide access for the
# session's lifetime - never account-admin. Scoping must ride AssumeRole: E0
# verified live that GetSessionToken silently IGNORES its Policy parameter
# (issue #20, 2026-09-21).
resource "aws_iam_role" "sandbox_storage_mount" {
  name = "${local.name_prefix}-sandbox-storage-mount-role"
  # 12h - the STS AssumeRole hard ceiling; matches
  # DEFAULT_SANDBOX_MOUNT_SESSION_DURATION_SECONDS in
  # front/lib/api/sandbox/s3/token.ts. The role name literal is reconstructed
  # by that module's SANDBOX_STORAGE_MOUNT_ROLE_NAME constant (or overridden
  # via the DUST_SANDBOX_STORAGE_MOUNT_ROLE_ARN env) - keep them in lockstep.
  max_session_duration = 43200

  assume_role_policy = jsonencode({
    Version = "2012-10-17"
    Statement = [
      {
        Sid    = "FrontTaskAndDeployAdminAssume"
        Effect = "Allow"
        Action = "sts:AssumeRole"
        Principal = {
          AWS = [
            aws_iam_role.d2_front_task.arn,
            # Out-of-band deploy admin role - local.sandbox_battery_admin_role_arn
            # (locals.tf, the cloudtrail_arn class of external literal). Exists
            # here ONLY as the host-side verification battery's principal
            # (front/scripts/e1_verify_session_scoping.ts); it grants the
            # battery nothing beyond this role's own contents.
            local.sandbox_battery_admin_role_arn
          ]
        }
      },
    ]
  })

  tags = merge(local.common_tags, {
    Name  = "${local.name_prefix}-sandbox-storage-mount-role"
    Phase = "E"
  })
}

# E1 (#21): the identity-policy floor for the intersection semantics. The
# inline session policy (built app-side per mount) NARROWS this grant to a
# prefix; AWS evaluates the two in INTERSECTION. DO NOT "tighten" this below
# what any session policy expects - that silently breaks every sandbox mount
# (diagnostic rule: a probe showing MORE access than expected means THIS
# policy is too fat; LESS and the session policy typo'd the prefix).
# private-uploads ONLY for s3 - no wildcard buckets - plus the foundation CMK
# crypto pair the bucket's SSE-KMS encryption makes mandatory for object
# writes/reads (same statement front_task_s3 carries for the same key).
resource "aws_iam_role_policy" "sandbox_storage_mount_private_uploads" {
  name = "${local.name_prefix}-sandbox-storage-mount-private-uploads"
  role = aws_iam_role.sandbox_storage_mount.id

  policy = jsonencode({
    Version = "2012-10-17"
    Statement = [
      {
        Sid    = "PrivateUploadsBucketLevel"
        Effect = "Allow"
        Action = ["s3:ListBucket"]
        Resource = [
          aws_s3_bucket.app["private-uploads"].arn,
        ]
      },
      {
        Sid    = "PrivateUploadsObjectsAllPrefixes"
        Effect = "Allow"
        Action = [
          "s3:GetObject",
          "s3:PutObject",
          "s3:DeleteObject",
        ]
        Resource = [
          "${aws_s3_bucket.app["private-uploads"].arn}/*",
        ]
      },
      {
        # Live-caught by the E1 battery (2026-09-21): the C6 app buckets are
        # SSE-KMS with the foundation CMK, so EVERY PutObject additionally
        # needs kms:GenerateDataKey (and reading existing objects
        # kms:Decrypt) - without this statement writes fail AccessDenied
        # even with s3:PutObject granted, in-prefix and floor alike.
        Sid    = "FoundationKmsForSseS3"
        Effect = "Allow"
        Action = [
          "kms:Decrypt",
          "kms:GenerateDataKey",
        ]
        Resource = [
          aws_kms_key.foundation.arn,
        ]
      },
    ]
  })
}

# E1 (#21): the front task role may assume the sandbox storage mount role -
# and nothing else (scoped resource, never "*"). This is the only
# privilege-granting change to d2_front_task from E1.
resource "aws_iam_role_policy" "d2_front_task_assume_sandbox_storage_mount" {
  name = "${local.name_prefix}-front-task-assume-sandbox-storage-mount"
  role = aws_iam_role.d2_front_task.id

  policy = jsonencode({
    Version = "2012-10-17"
    Statement = [
      {
        Sid      = "AssumeSandboxStorageMountRoleOnly"
        Effect   = "Allow"
        Action   = ["sts:AssumeRole"]
        Resource = [aws_iam_role.sandbox_storage_mount.arn]
      },
    ]
  })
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

# #88: the CORE task role (the Rust storage port's default-credential-chain
# principal - no GCP credentials are or should be present in core tasks).
resource "aws_iam_role" "d2_core_task" {
  name               = "${local.name_prefix}-core-task-role"
  assume_role_policy = data.aws_iam_policy_document.ecs_tasks_assume.json

  tags = merge(local.common_tags, {
    Name  = "${local.name_prefix}-core-task-role"
    Phase = "D"
  })
}

resource "aws_iam_role_policy_attachment" "d2_core_task_s3" {
  # The #88 policy (s3.tf) - scoped to the 3 core object-storage buckets.
  role       = aws_iam_role.d2_core_task.name
  policy_arn = aws_iam_policy.core_task_s3.arn
}

# D5 (#17): the LITELLM task role - the only D2-family task role whose job is
# an AWS DATA API: the proxy invokes Bedrock with the container's own
# credential chain (ECS injects AWS_CONTAINER_CREDENTIALS_RELATIVE_URI; NO
# static AWS keys anywhere - the config.yaml region params pin ap-southeast-2
# per model entry). Scope: every litellm/config.yaml alias is a NATIVE
# foundation model in ap-southeast-2 (B2-verified 2026-08-11), so
# foundation-model/* in-region is the complete grant. If a future alias uses
# a cross-region INFERENCE PROFILE, its ARN class
# (arn:aws:bedrock:<region>:<acct>:inference-profile/*) must be added here.
resource "aws_iam_role" "d2_litellm_task" {
  name               = "${local.name_prefix}-litellm-task-role"
  assume_role_policy = data.aws_iam_policy_document.ecs_tasks_assume.json

  tags = merge(local.common_tags, {
    Name  = "${local.name_prefix}-litellm-task-role"
    Phase = "D"
  })
}

resource "aws_iam_role_policy" "d2_litellm_task_bedrock" {
  name = "${local.name_prefix}-litellm-task-bedrock"
  role = aws_iam_role.d2_litellm_task.id

  # TWO Resource shapes are required (live-verified 2026-09-01, D5 stage B):
  # LiteLLM calls the Converse API with the model in the URL PATH
  # (POST /model/{modelId}/converse), and that path form authorizes against
  # a FIVE-segment model ARN (account position filled or empty:
  # ...:{var.region}:*:foundation-model/{id}) — NOT the canonical six-colon
  # form (:{var.region}:::foundation-model/{id}) that boto3's
  # invoke_model/converse-with-modelId-in-body evaluates against. With only
  # the canonical shape, every proxy completion 403s with "no identity-based
  # policy allows bedrock:InvokeModel" while the same model works under an
  # admin role — and the denials do NOT reach CloudTrail, so the trail looks
  # clean. Both shapes stay scoped to foundation-model/* in-region only.
  policy = jsonencode({
    Version = "2012-10-17"
    Statement = [
      {
        Sid    = "InvokeBedrockModels"
        Effect = "Allow"
        Action = [
          "bedrock:InvokeModel",
          "bedrock:InvokeModelWithResponseStream",
        ]
        Resource = [
          "arn:aws:bedrock:${var.region}:::foundation-model/*",
          "arn:aws:bedrock:${var.region}:*:foundation-model/*",
          # LIVE-VERIFIED 2026-09-02: Anthropic models in-region serve ONLY via
          # SYSTEM-DEFINED cross-region inference profiles (config.yaml `au.`
          # ids) — profile invocations authorize against this ARN class
          # (account position filled: the profile ARN carries the account id).
          "arn:aws:bedrock:${var.region}:*:inference-profile/*",
          # The au. profiles route to ap-southeast-2 AND ap-southeast-4 — the
          # routed leg authorizes against the FOUNDATION-MODEL ARN in the
          # DESTINATION region (live denial: ap-southeast-4 foundation-model).
          "arn:aws:bedrock:ap-southeast-4:::foundation-model/*",
          "arn:aws:bedrock:ap-southeast-4:*:foundation-model/*",
          # LIVE-VERIFIED 2026-09-07: GLOBAL models (nova-2-lite class) are
          # served through the `global.*` inference profiles and authorize
          # against an EMPTY-REGION foundation-model ARN — none of the
          # in-region shapes above match it (live denial through the deployed
          # proxy: "not authorized to perform: bedrock:InvokeModel on
          # resource: arn:aws:bedrock:::foundation-model/amazon.nova-2-lite-v1:0"
          # while the same id invokes OK under an admin role). Both shapes,
          # same doctrine as the in-region pair above.
          "arn:aws:bedrock:::foundation-model/*",
          "arn:aws:bedrock::*:foundation-model/*",
        ]
      },
    ]
  })
}

# (4) Execution roles: exactly what ECS needs to start each family's tasks -
# pull the family's image(s) from ECR, write the family's logs, read the
# family's ONE secret. The C5 scoping lesson ( incident 2026-08-20): every
# grant names exact ARNs; the only *-scoped action is
# ecr:GetAuthorizationToken, which is a global (no-resource) API.
locals {
  # family -> { images, log_groups, secrets }
  d2_execution = {
    front = {
      images     = ["dust/front-api", "dust/front-workers"]
      log_groups = ["/aws/ecs/${local.name_prefix}-front-api", "/aws/ecs/${local.name_prefix}-front-workers"]
      secrets    = ["front", "datadog"]
    }
    # core: TWO app secrets since D4 (#16) - the core-migrate run-task (init_db)
    # initializes BOTH stores, so the core execution role also reads the oauth
    # family secret (exactly one extra key: OAUTH_DATABASE_URI). Plus litellm
    # since the Bedrock-embeddings change: core injects the proxy master key
    # as CORE_DATA_SOURCES_OPENAI_API_KEY.
    core       = { images = ["dust/core"], log_groups = ["/aws/ecs/${local.name_prefix}-core"], secrets = ["core", "oauth", "litellm", "datadog"] }
    oauth      = { images = ["dust/oauth"], log_groups = ["/aws/ecs/${local.name_prefix}-oauth"], secrets = ["oauth", "datadog"] }
    connectors = { images = ["dust/connectors"], log_groups = ["/aws/ecs/${local.name_prefix}-connectors", "/aws/ecs/${local.name_prefix}-connectors-workers"], secrets = ["connectors", "datadog"] }
    # tika: thin upstream image, no APP secrets - but D8 gave it a log_router,
    # so its execution role reads the shared datadog secret (exactly one key).
    tika = { images = ["dust/tika"], log_groups = ["/aws/ecs/${local.name_prefix}-tika"], secrets = ["datadog"] }
    # D5 (#17): litellm thin build - ONE app secret (the master key family).
    litellm = {
      images     = ["dust/litellm"]
      log_groups = ["/aws/ecs/${local.name_prefix}-litellm"]
      secrets    = ["litellm", "datadog"]
    }
    # Web-session sidecar (#203/#205 as amended): own image + ONE app secret
    # (the Browserless token, same source value as the front family's managed
    # key) + the D8 shared datadog secret for its log_router.
    web-session = {
      images     = ["dust/web-session"]
      log_groups = ["/aws/ecs/${local.name_prefix}-web-session"]
      secrets    = ["web-session", "datadog"]
    }
    # DBM (spec #283): the monitoring agent family - the datadog-db secret
    # for the DBM check passwords + the shared datadog secret for the agent's
    # OWN DD_API_KEY (no log_router on this family - the agent's logs go
    # plain awslogs via the execution role's WriteOwnLogs - but the agent
    # process itself cannot ship a byte to Datadog without the key).
    datadog-agent = {
      images     = ["dust/datadog-agent"]
      log_groups = ["/aws/ecs/${local.name_prefix}-datadog-agent"]
      secrets    = ["datadog-db", "datadog"]
    }
    # E6 (#26): the egress proxy - own image + ONE app secret (the shared JWT
    # secret, same source value as the front family's) + the D8 shared
    # datadog secret for its log_router.
    egress-proxy = {
      images     = ["dust/egress-proxy"]
      log_groups = ["/aws/ecs/${local.name_prefix}-egress-proxy"]
      secrets    = ["egress-proxy", "datadog"]
    }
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
    # The secret statement is appended ONLY for families that inject at least
    # one (secrets != []). Since D8 every family injects the shared datadog
    # key, so all six read exactly that; tika (#104) reads NO app family
    # secret - its only grant is the datadog one its log_router needs.
    Statement = concat(
      [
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
      ],
      length(each.value.secrets) == 0 ? [] : [
        {
          # Scoped to the family's OWN secrets (C5 lesson: bare ARN + :*
          # covers the ARN itself and its versions; never secretsmanager:*).
          # Single-secret families render the exact pre-D4 resource list.
          Sid    = "ReadOwnSecret"
          Effect = "Allow"
          Action = ["secretsmanager:GetSecretValue"]
          Resource = flatten([
            for s in each.value.secrets : [
              aws_secretsmanager_secret.d2[s].arn,
              "${aws_secretsmanager_secret.d2[s].arn}:*",
            ]
          ])
        },
      ]
    )
  })
}

# (5) The shared app-task SG (D2-6) - the hub every D2 service task attaches.
# Ingress: 3000 from the ALB only (front-api is the sole ALB-facing service;
# the D1 front-api TG registers ip targets on 3000), plus SELF rules on the
# four service ports for inter-service calls over the Cloud Map private DNS
# names (all five tasks share this SG, so service-to-service traffic is
# self-sourced). Egress all: image pull via NAT, DNS, data stores, SaaS APIs.
# Every Phase C data-store SG tightens its client ingress to THIS SG (the
# "D2 tightens" TODOs in rds.tf / opensearch.tf / elasticache.tf / qdrant.tf
# / temporal.tf - edited in this same change).
resource "aws_security_group" "d2_app_task" {
  name        = "${local.name_prefix}-app-task"
  description = "Shared SG for the ${local.name_prefix} D2 app ECS tasks: 3000 from the ALB, service ports self, all egress."
  vpc_id      = aws_vpc.main.id

  ingress {
    description     = "front-api (3000) from the public ALB only"
    from_port       = 3000
    to_port         = 3000
    protocol        = "tcp"
    security_groups = [aws_security_group.alb.id]
  }

  ingress {
    description = "Inter-service: front-api 3000 (connectors to front-api via Cloud Map)"
    from_port   = 3000
    to_port     = 3000
    protocol    = "tcp"
    self        = true
  }

  ingress {
    description = "Inter-service: tika 9998 (every family to tika via Cloud Map)"
    from_port   = 9998
    to_port     = 9998
    protocol    = "tcp"
    self        = true
  }

  # D5 (#17): the litellm proxy - called by the front family (LiteLLMStream
  # client) over litellm.prossima.internal:4000.
  ingress {
    description = "Inter-service: litellm 4000 (front family to the LLM proxy via Cloud Map)"
    from_port   = 4000
    to_port     = 4000
    protocol    = "tcp"
    self        = true
  }

  ingress {
    description = "Inter-service: core-api 3001 (front-api to core via Cloud Map)"
    from_port   = 3001
    to_port     = 3001
    protocol    = "tcp"
    self        = true
  }

  # Public webhook ingress (8): the ALB forwards connectors.app host traffic
  # AND runs the connectors TG health checks against port 3002 - both
  # originate from the ALB SG (IP-target health checks source from the
  # load balancer). Without this rule the TG never goes healthy.
  ingress {
    description     = "connectors webhooks + TG health checks (3002) from the public ALB only"
    from_port       = 3002
    to_port         = 3002
    protocol        = "tcp"
    security_groups = [aws_security_group.alb.id]
  }

  ingress {
    description = "Inter-service: connectors 3002 (front-api to connectors via Cloud Map)"
    from_port   = 3002
    to_port     = 3002
    protocol    = "tcp"
    self        = true
  }

  ingress {
    description = "Inter-service: oauth 3006 (front-api, connectors, core to oauth via Cloud Map)"
    from_port   = 3006
    to_port     = 3006
    protocol    = "tcp"
    self        = true
  }

  # Web-session sidecar (#203/#205 as amended): called by the front family
  # (the web_session internal MCP server's tools) over
  # web-session.prossima.internal:3010.
  ingress {
    description = "Inter-service: web-session 3010 (front family to the browser-session sidecar via Cloud Map)"
    from_port   = 3010
    to_port     = 3010
    protocol    = "tcp"
    self        = true
  }

  # Egress proxy (E6, #26): the 7th service shares this SG. The task serves
  # PLAINTEXT in nlb-terminated mode — the task SG, not the process, is the
  # public guard; front's best-effort /invalidate-policy POSTs ride the self
  # path over Cloud Map like every inter-service call.
  # The NLB carries NO security group (see egress.tf): with SG-associated
  # NLBs the ip-target health checks failed every L4 probe live; SG-less,
  # the nodes source from their own private IPs - admitted by the public
  # subnets' CIDRs, a tighter rule than the old SG reference.
  ingress {
    description = "egress-proxy 4443 (forwarder traffic) from the egress NLB nodes only"
    from_port   = 4443
    to_port     = 4443
    protocol    = "tcp"
    cidr_blocks = [for s in aws_subnet.public : s.cidr_block]
  }

  ingress {
    description = "egress-proxy 8080 (TG health checks) from the egress NLB nodes only"
    from_port   = 8080
    to_port     = 8080
    protocol    = "tcp"
    cidr_blocks = [for s in aws_subnet.public : s.cidr_block]
  }

  ingress {
    description = "Inter-service: egress-proxy 8080 (front family /invalidate-policy via Cloud Map)"
    from_port   = 8080
    to_port     = 8080
    protocol    = "tcp"
    self        = true
  }

  egress {
    description = "All egress (ECR pull via NAT, DNS, data stores, SaaS APIs)"
    from_port   = 0
    to_port     = 0
    protocol    = "-1"
    cidr_blocks = ["0.0.0.0/0"]
  }

  tags = merge(local.common_tags, {
    Name  = "${local.name_prefix}-app-task"
    Phase = "D"
  })
}

# (6) Cloud Map private DNS (D2-4, pulled forward from D5): stable
# inter-service names. front-api CANNOT boot without CORE_API/CONNECTORS_API/
# OAUTH_API (prod-fatal env-check) and the ENI IPs behind them move on every
# redeploy - volatile IPs would make chat break on each deploy. All five
# services share the d2_app_task SG, so the inter-service traffic rides the
# self rules in (5). TEMPORAL_ADDRESS is deliberately NOT Cloud-Map'd: the
# temporal ECS service is one of the two #84-parked resources and cannot be
# Cloud Map name since #111 (was a tfvars-pinned ENI IP pre-#84).
resource "aws_service_discovery_private_dns_namespace" "app" {
  name        = "prossima.internal"
  description = "Private DNS for ${local.name_prefix} inter-service calls (D2)."
  vpc         = aws_vpc.main.id

  tags = merge(local.common_tags, {
    Name  = "${local.name_prefix}-cloudmap"
    Phase = "D"
  })
}

# One entry per service name; ECS services register their task IPs against
# their entry (service_registries below). No explicit health_check_custom_config:
# AWS hardcodes the ECS-health feed (threshold 1 - unhealthy task IPs drop out
# of DNS answers); the provider marks the old failure_threshold argument
# deprecated. D3 owns substantive readiness probes.
resource "aws_service_discovery_service" "d2" {
  for_each = toset(["core-api", "oauth", "connectors", "front-api", "tika", "temporal", "litellm", "web-session", "egress-proxy"])

  name         = each.value
  namespace_id = aws_service_discovery_private_dns_namespace.app.id

  dns_config {
    namespace_id   = aws_service_discovery_private_dns_namespace.app.id
    routing_policy = "MULTIVALUE"

    dns_records {
      ttl  = 10
      type = "A"
    }
  }

  tags = merge(local.common_tags, {
    Name  = "${local.name_prefix}-${replace(each.value, "/-/", "-")}-cloudmap"
    Phase = "D"
  })
}

locals {
  ecr_registry = "${data.aws_caller_identity.current.account_id}.dkr.ecr.${var.region}.amazonaws.com"

  # Single sources for the public zone (cookie domain derives from it; the
  # Hostinger CNAMEs and ACM SANs live against it) and the app-level region
  # union values (D6): the FRONT family runs the honest AWS region; the
  # CONNECTORS family keeps the GCP value - its REGION is a webhook-router
  # sharding key with its own union copy in the connectors workspace, and
  # flipping it needs the webhook-router entry audit (D6 follow-up).
  app_domain   = "prossimatech.com"
  app_region   = "us-central1"
  front_region = "ap-southeast-2"

  # C7 (#50): the public-asset delivery hostname (CloudFront + OAC,
  # cloudfront.tf) - a parent-zone name like connectors (#112: Hostinger
  # never serves app.* records). Single source for the ACM cert domain,
  # the distribution alias, and public_urls.assets below.
  assets_hostname = "assets.${local.app_domain}"

  # The SPA hostname (2026-09-19 rename: app.prossimatech.com ->
  # uday.prossimatech.com). A parent-zone name on purpose: Hostinger serves
  # the SPA as static hosting on it (#112: app.* names are masked by the
  # website-zone cut, parent-zone names like api/connectors/assets answer).
  # Single source for public_urls.app below (5 env vars across the front +
  # connectors task defs). The old app.prossimatech.com Hostinger website
  # stays up during the transition; CORS keeps both origins until it is
  # retired.
  app_hostname = "uday.${local.app_domain}"

  # Cloud Map service URLs (the inter-service contract; ports are the service
  # defaults verified against the code: core 3001, oauth 3006, connectors
  # 3002, front-api 3000).
  cloudmap = {
    core       = "http://core-api.prossima.internal:3001"
    oauth      = "http://oauth.prossima.internal:3006"
    connectors = "http://connectors.prossima.internal:3002"
    front_api  = "http://front-api.prossima.internal:3000"
    tika       = "http://tika.prossima.internal:9998"
    # D5 (#17): the LLM proxy's /v1 is appended by the consumer env var
    # (LITELLM_BASE_URL) because the OpenAI client concatenates
    # /chat/completions onto the base - the URL map itself stays bare-origin
    # like the others.
    litellm = "http://litellm.prossima.internal:4000"
    # Web-session sidecar (#203 as amended): the web_session internal MCP
    # server's tools call it at this origin (WEB_SESSION_BASE_URL on the
    # front family).
    web_session = "http://web-session.prossima.internal:3010"
    # Egress proxy (E6, #26): the front families POST /invalidate-policy
    # cache busts here after policy writes (EGRESS_PROXY_INTERNAL_URL). The
    # HEALTH listener port - NOT the forwarder port the sandboxes use.
    egress_proxy = "http://egress-proxy.prossima.internal:8080"
  }

  # TEMPORAL_ADDRESS is a bare host:port (NOT a URL like the cloudmap map
  # above) - the Temporal client dial string. #111: the stable Cloud Map
  # name replaces the tfvars-pinned ENI IP (which broke all three consumer
  # families on every rotation redeploy until tfvars+apply+roll caught up).
  temporal_address_dns = "temporal.prossima.internal:7233"

  # Public URLs. The ALB is the main internet entry point (the Hostinger
  # `app` CNAME is live); connectors gets the D1-4 host rule below. Since
  # C7 the assets CloudFront distribution is a second, read-only entry
  # point (avatars - GET/HEAD only, no ALB involvement).
  #
  # `api` is an ORIGIN on purpose: every consumer of NEXT_PUBLIC_DUST_API_URL
  # goes through getApiBaseUrl() (front/lib/api/config.ts) and appends
  # "/api/..." itself (signup.ts, enterprise_connection.ts, the WorkOS
  # callback) - an /api-suffixed value here would produce /api/api/...
  # (NEXT_PUBLIC_DUST_APP_URL shares the same origin). It is the API HOST
  # (api.prossimatech.com - the ALB), not the SPA host: the server-side
  # WorkOS redirect_uri is built from it and must land on the API, and the
  # SPA bundle bakes the same value (.github/configs/us-central1/.env.prossima).
  public_urls = {
    app = "https://${local.app_hostname}"
    api = "https://api.${local.app_domain}"
    # Parent-zone name (2026-08-29, #112): Hostinger never serves app.*
    # records from the domain panel - see route53.tf cert comment.
    connectors = "https://connectors.${local.app_domain}"
    # C7 (#50): public-asset delivery origin (avatars). The front family's
    # S3_PUBLIC_BASE_URL and the s3_public_base_url output read THIS entry.
    assets = "https://${local.assets_hostname}"
  }
}

# (7) Task definitions - core, oauth, connectors. X86_64 (D2-2). Images ride
# the mutable `latest` tag (repos are IMMUTABLE_WITH_EXCLUSION so `latest` is
# the one movable tag, rolled on every main push since #85); a deploy after a
# merge = force-new-deployment. F2 owns digest pinning + CodeDeploy.
#
# Secret binding contract: each `secrets` entry references a key that the
# populate script marks REQUIRED (a referenced-but-absent key fails the task
# at start - the loud bootstrap gate). OPTIONAL script keys are deliberately
# NOT referenced here.

# (4b) Datadog over FireLens - shared building blocks (D8). The pattern is
# the temporal one (temporal.tf, PR #84), generalized to every service
# family:
#   - the APP container logs with driver awsfirelens; fluent-bit resolves
#     ${DD_API_KEY} from the ROUTER's env (its ECS secrets block), so the
#     key never appears in task-def text (the 2026-09-04 connectors :6/:8
#     revisions embedded it in plaintext - codified away here);
#   - the log_router (aws-for-fluent-bit) owns firelensConfiguration and
#     writes ITS OWN logs to the family's EXISTING CloudWatch group under a
#     firelens/ stream prefix - reusing the group the execution role already
#     owns means ZERO IAM changes for logging (the console-default
#     /ecs/ecs-aws-firelens-sidecar-container group would need new grants:
#     the 2026-09-04 connectors launch failure);
#   - app stdout goes to Datadog ONLY (temporal precedent): CloudWatch keeps
#     the firelens/ router streams; the app's own CW streams stop growing.
#   - the datadog-agent sidecar (APM + live process metrics) rides only the
#     families decided in D8: both front tasks, both connectors tasks. It is
#     deliberately essential=FALSE: monitoring must never take a service
#     down (an agent crash stops traces/metrics, the task keeps serving);
#     the log_router stays essential=TRUE per the FireLens contract - a dead
#     router silently loses logs, so the task is replaced instead.
locals {
  # Families whose task defs carry the datadog-agent sidecar (APM + process
  # metrics). core/oauth (Rust, no dd-trace), tika (upstream JVM), litellm
  # (upstream python proxy) are logs-only.
  datadog_agent_families = toset(["front-api", "front-workers", "connectors", "connectors-workers"])

  # The app container's awsfirelens logConfiguration (identical for every
  # family - only the router differs, by log group). "Name" MUST be exactly
  # this key: FireLens config generation requires it to select the output
  # plugin (the 2026-09-04 incident: a lowercase "name" on the
  # datadog-agent container failed EVERY task launch with "missing output
  # key Name"). agent containers carry NO awsfirelens config at all.
  # NO mode/max-buffer-size HERE (live-verified 2026-09-04, review R3
  # attempt reverted): unlike awslogs, the ECS agent does NOT consume these
  # docker-level keys for awsfirelens - they pass into the fluent-bit
  # OUTPUT section, which this generator mangles to output:null and the
  # router exits 255 (task 60c138b4, tika :3). Backpressure protection is
  # the router-side buffers + fluent-bit's own retry pipeline (temporal's
  # proven shape). Revisit only with a router-image upgrade.
  datadog_firelens_log = {
    for fam, svc in local.d2_services : fam => {
      logDriver = "awsfirelens"
      options = {
        Name     = "datadog"
        Host     = "http-intake.logs.datadoghq.com"
        TLS      = "on"
        provider = "ecs"
        apikey   = "$${DD_API_KEY}"
      }
    }
  }

  # The log_router container, one per family (log group is the only per-
  # family part). No awslogs-create-group: the family group is a MANAGED
  # aws_cloudwatch_log_group.d2 resource (the C5 lesson - no create-group
  # permission grants, no unbounded groups). Non-blocking with a 25MB
  # buffer: a slow Datadog intake must never stall the app's stdout.
  datadog_log_router = {
    for fam, svc in local.d2_services : fam => {
      name      = "log_router"
      image     = "public.ecr.aws/aws-observability/aws-for-fluent-bit:stable"
      essential = true

      firelensConfiguration = {
        type = "fluentbit"
      }

      # The ECS API stores user "0" for firelens log_router containers on
      # every register - capture it so config == API shape (#128; same as
      # temporal.tf's router).
      user = "0"

      # Explicit empties - the ECS API returns these normalized fields on
      # every register (#128). See the app containers' sibling notes.
      environment    = []
      portMappings   = []
      mountPoints    = []
      systemControls = []
      volumesFrom    = []

      # Resolves the ${DD_API_KEY} placeholder in the app container's
      # awsfirelens options (FireLens secret substitution reads the ROUTER's
      # environment, not the app's).
      secrets = [
        { name = "DD_API_KEY", valueFrom = "${aws_secretsmanager_secret.d2["datadog"].arn}:DD_API_KEY::" },
      ]

      logConfiguration = {
        logDriver = "awslogs"
        options = {
          awslogs-group         = aws_cloudwatch_log_group.d2[fam].name
          awslogs-region        = var.region
          awslogs-stream-prefix = "firelens"
          mode                  = "non-blocking"
          max-buffer-size       = "25m"
        }
      }
    }
  }

  # The datadog-agent sidecar (only datadog_agent_families). Same env
  # contract as the temporal agent (ECS_FARGATE autodiscovery + APM on +
  # the site). Its OWN logs go to the family group (datadog-agent/ prefix)
  # so "traces not arriving" is debuggable from CloudWatch.
  datadog_agent = {
    for fam in local.datadog_agent_families : fam => {
      name      = "datadog-agent"
      image     = "public.ecr.aws/datadog/agent:latest"
      essential = false

      environment = [
        { name = "ECS_FARGATE", value = "true" },
        { name = "DD_APM_ENABLED", value = "true" },
        { name = "DD_SITE", value = "datadoghq.com" },
      ]

      # Explicit empties - the ECS API returns these normalized fields on
      # every register (#128).
      portMappings   = []
      mountPoints    = []
      systemControls = []
      volumesFrom    = []

      secrets = [
        { name = "DD_API_KEY", valueFrom = "${aws_secretsmanager_secret.d2["datadog"].arn}:DD_API_KEY::" },
      ]

      logConfiguration = {
        logDriver = "awslogs"
        options = {
          awslogs-group         = aws_cloudwatch_log_group.d2[fam].name
          awslogs-region        = var.region
          awslogs-stream-prefix = "datadog-agent"
        }
      }
    }
  }

  # The front app containers' tracer activation: front/lib/api/config.ts
  # getOptionalDatadogApiKey() reads plain env DD_API_KEY and the D4-hardened
  # tracer (lazy Proxy, noop degradation) loads dd-trace exactly when it is
  # present. NOT in d2_front_common_secrets on purpose: this key comes from
  # the shared datadog secret, not the front family payload (rotation stays
  # single-point; the contract test checks the datadog family).
  datadog_tracer_secret = { name = "DD_API_KEY", valueFrom = "${aws_secretsmanager_secret.d2["datadog"].arn}:DD_API_KEY::" }
}

resource "aws_ecs_task_definition" "core" {
  family                   = "${local.name_prefix}-core"
  requires_compatibilities = ["FARGATE"]
  network_mode             = "awsvpc"
  cpu                      = 1024
  memory                   = 2048
  execution_role_arn       = aws_iam_role.d2_execution["core"].arn
  task_role_arn            = aws_iam_role.d2_core_task.arn

  runtime_platform {
    operating_system_family = "LINUX"
    cpu_architecture        = "X86_64"
  }

  container_definitions = jsonencode([
    {
      name      = "core"
      image     = "${local.ecr_registry}/dust/core:latest"
      essential = true

      portMappings = [
        {
          containerPort = 3001
          hostPort      = 3001
          protocol      = "tcp"
        },
      ]

      # The Qdrant internal CA is PUBLIC material (output qdrant_ca_cert) but
      # must reach the OS trust store: qdrant-client 1.18 builds TLS from the
      # system bundle only (no CA-pinning API). It rides as base64 PLAIN env
      # and the command wrapper decodes + appends it to the Debian bundle
      # before exec - no image rebuild, no secret, idempotent per fresh task.
      # README C4 said "bake into the core image"; the wrapper achieves the
      # same trust without dragging a TF-generated cert through CI.
      entrypoint = ["/bin/sh", "-c"]
      command = [
        "printf '%s' \"$QDRANT_CA_PEM_B64\" | base64 -d >> /etc/ssl/certs/ca-certificates.crt && exec core-api",
      ]

      environment = [
        { name = "CORE_PORT", value = "3001" },
        # #88: the Rust object-storage port - same switch the Node services
        # use; the 3 buckets the core stores read/write (app_buckets map).
        { name = "STORAGE_BACKEND", value = "s3" },
        { name = local.app_buckets["tables"], value = aws_s3_bucket.app["tables"].id },
        { name = local.app_buckets["table-updates"], value = aws_s3_bucket.app["table-updates"].id },
        { name = local.app_buckets["data-sources"], value = aws_s3_bucket.app["data-sources"].id },
        { name = "RUST_LOG", value = "info" },
        { name = "ELASTICSEARCH_URL", value = "https://${aws_opensearch_domain.app.endpoint}" },
        { name = "ELASTICSEARCH_USERNAME", value = var.opensearch_master_username },
        { name = "QDRANT_CLUSTER_0_URL", value = local.qdrant_grpc_url },
        { name = "QDRANT_CA_PEM_B64", value = base64encode(tls_self_signed_cert.qdrant_ca.cert_pem) },
        # D2-5: see file header. VPC + SG internal; D7/F own real API keys.
        { name = "DISABLE_API_KEY_CHECK", value = "true" },
        # core calls oauth lazily (oauth/client.rs); Cloud Map name, no key
        # while the check is disabled.
        { name = "OAUTH_API", value = local.cloudmap.oauth },
        # Data-source document embeddings: core's OpenAI embedder pointed at
        # the in-VPC LiteLLM proxy, which serves /v1/embeddings on Bedrock
        # Titan v2 (1536-dim) under the text-embedding-3-* aliases — keeps
        # embeddings off public OpenAI on a Bedrock-only stack.
        { name = "CORE_DATA_SOURCES_OPENAI_EMBEDDINGS_BASE_URL", value = "${local.cloudmap.litellm}/v1" },
      ]

      # Readiness on the substantive unauthenticated GET /ready (D3 #15):
      # a real SELECT 1 through the store's pool within 2s; 503 names the
      # failed dependency. Through this check (and the Cloud Map ECS-health
      # feed) a task whose DB is down stops receiving traffic. ECS has ONE
      # container check (no liveness/readiness split), and core runs a
      # SINGLE task (#132 owns HA): retries 10 (~5min at this interval) lets
      # a transient blip drain traffic without churning the only task, and
      # lets most real outages recover IN PLACE (kill/replace of the single
      # task amplifies an outage instead of riding it out). The trivial
      # GET / stays as the route's liveness marker (curl in the runtime
      # image serves both, Dockerfile).
      healthCheck = {
        command     = ["CMD-SHELL", "curl -fsS http://localhost:3001/ready || exit 1"]
        interval    = 30
        timeout     = 5
        retries     = 10
        startPeriod = 60
      }

      secrets = [
        { name = "CORE_DATABASE_URI", valueFrom = "${aws_secretsmanager_secret.d2["core"].arn}:CORE_DATABASE_URI::" },
        { name = "ELASTICSEARCH_PASSWORD", valueFrom = "${aws_secretsmanager_secret.d2["core"].arn}:ELASTICSEARCH_PASSWORD::" },
        { name = "QDRANT_CLUSTER_0_API_KEY", valueFrom = "${aws_secretsmanager_secret.d2["core"].arn}:QDRANT_CLUSTER_0_API_KEY::" },
        # core's redis crate has no TLS feature (follow-up issue, ticket 05):
        # the env must EXIST (the table-upserts worker unwraps it at boot and
        # panics otherwise) but connections fail per-use until the crate gains
        # TLS. Known-degraded, not boot-fatal.
        { name = "REDIS_URI", valueFrom = "${aws_secretsmanager_secret.d2["core"].arn}:REDIS_URI::" },
        # The LiteLLM proxy master key — core's embedding auth when
        # CORE_DATA_SOURCES_OPENAI_EMBEDDINGS_BASE_URL points at the proxy
        # (the same value the front family injects as
        # DUST_MANAGED_LITELLM_API_KEY).
        { name = "CORE_DATA_SOURCES_OPENAI_API_KEY", valueFrom = "${aws_secretsmanager_secret.d2["litellm"].arn}:LITELLM_MASTER_KEY::" },
      ]

      # D8: app stdout ships to Datadog via the log_router (see (4b)); the
      # family's CW group keeps only the router's own firelens/ streams.
      # Explicit empties - the ECS API returns these normalized fields on
      # every register (#128).
      mountPoints    = []
      systemControls = []
      volumesFrom    = []

      logConfiguration = local.datadog_firelens_log["core"]
    },
    local.datadog_log_router["core"],
  ])

  tags = merge(local.common_tags, {
    Name  = "${local.name_prefix}-core"
    Phase = "D"
  })
}

resource "aws_ecs_task_definition" "oauth" {
  family                   = "${local.name_prefix}-oauth"
  requires_compatibilities = ["FARGATE"]
  network_mode             = "awsvpc"
  cpu                      = 512
  memory                   = 1024
  execution_role_arn       = aws_iam_role.d2_execution["oauth"].arn
  task_role_arn            = null

  runtime_platform {
    operating_system_family = "LINUX"
    cpu_architecture        = "X86_64"
  }

  container_definitions = jsonencode([
    {
      name      = "oauth"
      image     = "${local.ecr_registry}/dust/oauth:latest"
      essential = true

      portMappings = [
        {
          containerPort = 3006
          hostPort      = 3006
          protocol      = "tcp"
        },
      ]

      # GitHub App private keys (both apps): core's github provider reads
      # each PEM from a FILE PATH (OAUTH_GITHUB_APP(_PLATFORM_ACTIONS)?
      # _PRIVATE_KEY_PATH, core/src/oauth/providers/github.rs - jsonwebtoken
      # needs the key material) but ECS secrets inject env VARS only. The
      # wrapper materializes each injected PEM to /tmp, points the PATH var
      # at it, drops the raw secrets from the process env, then execs - the
      # no-rebuild pattern of the core Qdrant CA wrapper (see above). umask
      # 077: the two PEM files are the plaintext keys at rest in the task,
      # created 0600 to match the populate script's fail-closed posture on
      # world-readable source files. Each lazy_static initializes on that
      # app's FIRST flow, never at boot; a missing or invalid PEM is an
      # oauth-side PANIC inside that request's handler (the unwrap chain),
      # user-visibly a 500 of that flow alone - the front setup routes gate
      # first (their getters read the front-env slugs, which fail before
      # oauth is ever called).
      entrypoint = ["/bin/sh", "-c"]
      command = [
        "umask 077 && printf '%s' \"$OAUTH_GITHUB_APP_PRIVATE_KEY\" > /tmp/github_app_private_key.pem && export OAUTH_GITHUB_APP_PRIVATE_KEY_PATH=/tmp/github_app_private_key.pem && unset OAUTH_GITHUB_APP_PRIVATE_KEY && printf '%s' \"$OAUTH_GITHUB_APP_PLATFORM_ACTIONS_PRIVATE_KEY\" > /tmp/github_app_platform_actions_private_key.pem && export OAUTH_GITHUB_APP_PLATFORM_ACTIONS_PRIVATE_KEY_PATH=/tmp/github_app_platform_actions_private_key.pem && unset OAUTH_GITHUB_APP_PLATFORM_ACTIONS_PRIVATE_KEY && exec oauth",
      ]

      environment = [
        { name = "OAUTH_PORT", value = "3006" },
        { name = "RUST_LOG", value = "info" },
        { name = "DISABLE_API_KEY_CHECK", value = "true" },
      ]

      # Readiness on the substantive unauthenticated GET /ready (D3 #15):
      # a real SELECT 1 through the oauth store's pool within 2s; 503 names
      # the failed dependency. Same single-check + single-task tradeoff as
      # core (retries 10, ~5min: blips drain traffic, most real outages
      # recover in place; #132 owns HA). The trivial GET / stays as the
      # route's liveness marker.
      healthCheck = {
        command     = ["CMD-SHELL", "curl -fsS http://localhost:3006/ready || exit 1"]
        interval    = 30
        timeout     = 5
        retries     = 10
        startPeriod = 60
      }

      secrets = [
        { name = "OAUTH_DATABASE_URI", valueFrom = "${aws_secretsmanager_secret.d2["oauth"].arn}:OAUTH_DATABASE_URI::" },
        { name = "OAUTH_ENCRYPTION_KEY", valueFrom = "${aws_secretsmanager_secret.d2["oauth"].arn}:OAUTH_ENCRYPTION_KEY::" },
        { name = "REDIS_URI", valueFrom = "${aws_secretsmanager_secret.d2["oauth"].arn}:REDIS_URI::" },
        # GitHub App (D2-7 provider-enablement pattern): the client ID is
        # the JWT `iss` (github.rs), the private key signs the installation
        # token exchange. Both land in Secrets Manager via the populate
        # script's oauth family (sources: .env.aws-prod-github.local).
        { name = "OAUTH_GITHUB_APP_CLIENT_ID", valueFrom = "${aws_secretsmanager_secret.d2["oauth"].arn}:OAUTH_GITHUB_APP_CLIENT_ID::" },
        { name = "OAUTH_GITHUB_APP_PRIVATE_KEY", valueFrom = "${aws_secretsmanager_secret.d2["oauth"].arn}:OAUTH_GITHUB_APP_PRIVATE_KEY::" },
        # platform_actions GitHub App (the assistant's WRITE tools - issues
        # / PR reviews): same pair, separate app so the read-only
        # data-source connector stays read-only (sources:
        # .env.aws-prod-github-actions.local).
        { name = "OAUTH_GITHUB_APP_PLATFORM_ACTIONS_CLIENT_ID", valueFrom = "${aws_secretsmanager_secret.d2["oauth"].arn}:OAUTH_GITHUB_APP_PLATFORM_ACTIONS_CLIENT_ID::" },
        { name = "OAUTH_GITHUB_APP_PLATFORM_ACTIONS_PRIVATE_KEY", valueFrom = "${aws_secretsmanager_secret.d2["oauth"].arn}:OAUTH_GITHUB_APP_PLATFORM_ACTIONS_PRIVATE_KEY::" },
        # Google Drive OAuth (2026-09-08): plain id/secret exchange, no PEM
        # wrapper, no webhook (delta-poll sync) (source:
        # .env.aws-prod-gdrive.local).
        { name = "OAUTH_GOOGLE_DRIVE_CLIENT_ID", valueFrom = "${aws_secretsmanager_secret.d2["oauth"].arn}:OAUTH_GOOGLE_DRIVE_CLIENT_ID::" },
        { name = "OAUTH_GOOGLE_DRIVE_CLIENT_SECRET", valueFrom = "${aws_secretsmanager_secret.d2["oauth"].arn}:OAUTH_GOOGLE_DRIVE_CLIENT_SECRET::" },
      ]

      # D8: Datadog via the log_router (see (4b)) - logs-only family.
      # Explicit empties - the ECS API returns these normalized fields on
      # every register (#128).
      mountPoints    = []
      systemControls = []
      volumesFrom    = []

      logConfiguration = local.datadog_firelens_log["oauth"]
    },
    local.datadog_log_router["oauth"],
  ])

  tags = merge(local.common_tags, {
    Name  = "${local.name_prefix}-oauth"
    Phase = "D"
  })
}

# (7) connectors family. The WEB service (API server, port 3002, ALB webhook
# ingress) and the WORKERS service (Temporal sync workers, #90) share ONE
# image, ONE env/secret contract, ONE execution role - the locals below keep
# both task defs in lockstep, mirroring the front family.
locals {
  d2_connectors_common_env = [
    { name = "NODE_ENV", value = "production" },
    # D0 made connectors GCP-free under s3: STORAGE_BACKEND=s3 + the
    # default AWS credential chain (the attached connectors task role).
    { name = "STORAGE_BACKEND", value = "s3" },
    { name = "AWS_REGION", value = var.region },
    # Same ElastiCache handshake contract as the front family
    # (connectors/src/types/shared/redis_client.ts mirrors redis_tls.ts).
    { name = "REDIS_TLS_CA", value = file("${path.module}/certs/amazon-root-cas.pem") },
    # REGION is the connectors-side region key: it feeds the webhook-router
    # config sync (region-keyed entries) and keys config paths, not AWS.
    # Deliberately still the GCP value - the D6 follow-up owns that flip
    # and the webhook-router read-path audit it requires.
    { name = "REGION", value = local.app_region },
    # The 2 D0 buckets, wired via the purpose->env-var pair (s3.tf).
    { name = local.connectors_buckets["tmp-sync"], value = aws_s3_bucket.connectors["tmp-sync"].id },
    { name = local.connectors_buckets["webhook-router-config"], value = aws_s3_bucket.connectors["webhook-router-config"].id },
    { name = "DUST_FRONT_API", value = local.cloudmap.front_api },
    { name = "OAUTH_API", value = local.cloudmap.oauth },
    { name = "CONNECTORS_PUBLIC_URL", value = local.public_urls.connectors },
    # Bot response paths build conversation links via getDustAppUrl()
    # (connectors/src/lib/api/config.ts) - without DUST_APP_URL (and no
    # DUST_CLIENT_FACING_URL fallback) every bot reply 500s. Public app
    # origin, same value the front family serves under.
    { name = "DUST_APP_URL", value = local.public_urls.app },
    # Binary-document text extraction (#104): the tika service on Cloud Map
    # (the TextExtraction client calls ${URL}/tika/).
    { name = "TEXT_EXTRACTION_URL", value = local.cloudmap.tika },
    # Self-hosted Temporal (C5) via the stable Cloud Map name (#111): the
    # ENI moves on every redeploy (incl. the ~weekly rotation-Lambda
    # force-deploy) but the DNS record follows the task - no more
    # tfvars+apply+roll chase after temporal restarts.
    { name = "TEMPORAL_ADDRESS", value = local.temporal_address_dns },
    { name = "TEMPORAL_MTLS", value = "off" },
    { name = "TEMPORAL_NAMESPACE", value = "default" },
    { name = "TEMPORAL_CONNECTORS_NAMESPACE", value = "default" },
  ]

  d2_connectors_common_secrets = [
    { name = "CONNECTORS_DATABASE_URI", valueFrom = "${aws_secretsmanager_secret.d2["connectors"].arn}:CONNECTORS_DATABASE_URI::" },
    { name = "CONNECTORS_DATABASE_READ_REPLICA_URI", valueFrom = "${aws_secretsmanager_secret.d2["connectors"].arn}:CONNECTORS_DATABASE_READ_REPLICA_URI::" },
    { name = "REDIS_URI", valueFrom = "${aws_secretsmanager_secret.d2["connectors"].arn}:REDIS_URI::" },
    { name = "REDIS_CACHE_URI", valueFrom = "${aws_secretsmanager_secret.d2["connectors"].arn}:REDIS_CACHE_URI::" },
    { name = "DUST_CONNECTORS_SECRET", valueFrom = "${aws_secretsmanager_secret.d2["connectors"].arn}:DUST_CONNECTORS_SECRET::" },
    { name = "DUST_CONNECTORS_WEBHOOKS_SECRET", valueFrom = "${aws_secretsmanager_secret.d2["connectors"].arn}:DUST_CONNECTORS_WEBHOOKS_SECRET::" },
    # GitHub webhook HMAC verification (middleware/auth.ts): absent =
    # 500 "Webhook secret is not defined." on every POST to
    # /webhooks/:secret/github. The public listener rule (8) exists for
    # exactly these routes, so the key is part of the REQUIRED contract.
    { name = "GITHUB_WEBHOOK_SECRET", valueFrom = "${aws_secretsmanager_secret.d2["connectors"].arn}:GITHUB_WEBHOOK_SECRET::" },
  ]
}

resource "aws_ecs_task_definition" "connectors" {
  family                   = "${local.name_prefix}-connectors"
  requires_compatibilities = ["FARGATE"]
  network_mode             = "awsvpc"
  cpu                      = 1024
  memory                   = 2048
  execution_role_arn       = aws_iam_role.d2_execution["connectors"].arn
  task_role_arn            = aws_iam_role.d2_connectors_task.arn

  runtime_platform {
    operating_system_family = "LINUX"
    cpu_architecture        = "X86_64"
  }

  container_definitions = jsonencode([
    {
      name      = "connectors"
      image     = "${local.ecr_registry}/dust/connectors:latest"
      essential = true

      portMappings = [
        {
          containerPort = 3002
          hostPort      = 3002
          protocol      = "tcp"
        },
      ]

      # Explicit empties - the ECS API returns these normalized fields on
      # every register; omitting them in config is a perpetual drift loop
      # (#128). See temporal.tf for the sibling note.
      mountPoints    = []
      systemControls = []
      volumesFrom    = []

      environment = local.d2_connectors_common_env

      secrets = local.d2_connectors_common_secrets

      # D8: Datadog via the log_router (see (4b)). This codifies the shape
      # hot-fixed live on 2026-09-04 (revisions :7/:8, after the console-made
      # :6 crash-looped) with TWO improvements: the apikey placeholder +
      # Secrets Manager (the live :6/:8 revisions carry it in plaintext), and
      # the agent at essential=false.
      logConfiguration = local.datadog_firelens_log["connectors"]
    },
    local.datadog_agent["connectors"],
    local.datadog_log_router["connectors"],
  ])

  tags = merge(local.common_tags, {
    Name  = "${local.name_prefix}-connectors"
    Phase = "D"
  })
}

# (8) connectors public webhook ingress (decision D1-4, recorded on #13,
# hostname revised 2026-08-29 on #112): a second target group + a HOST
# rule on the existing 443 listener. The hostname is the parent-zone
# connectors.prossimatech.com (cert SAN added with it) - the D2-era
# connectors.app.prossimatech.com plan is dead: Hostinger never serves
# app.* records from the domain panel (route53.tf comment carries the
# evidence). The DNS record is ONE Hostinger CNAME (connectors ->
# alb_dns_name), same shape as the working `api` record; inter-service
# traffic stays on Cloud Map private names.
resource "aws_lb_target_group" "connectors" {
  name        = "${local.name_prefix}-connectors"
  port        = 3002
  protocol    = "HTTP"
  target_type = "ip"
  vpc_id      = aws_vpc.main.id

  # Substantive readiness (D3 #15): GET /ready runs a real query through
  # the Sequelize pool (SELECT 1 within 2s) and answers 503 naming the
  # failed dependency when the DB is down - the ALB drains the target
  # instead of routing to a task that cannot serve. Interval 15s with
  # threshold 3 drains a bad target in ~45s (was ~90s at 30s) - webhook
  # traffic stops hitting a DB-down task twice as fast (#139). The trivial
  # GET / stays registered as the liveness marker.
  health_check {
    path                = "/ready"
    matcher             = "200"
    interval            = 15
    timeout             = 5
    healthy_threshold   = 3
    unhealthy_threshold = 3
  }

  tags = merge(local.common_tags, {
    Name  = "${local.name_prefix}-connectors-tg"
    Phase = "D"
  })
}

resource "aws_lb_listener_rule" "connectors_webhooks" {
  listener_arn = aws_lb_listener.https.arn
  priority     = 100

  action {
    type             = "forward"
    target_group_arn = aws_lb_target_group.connectors.arn
  }

  condition {
    host_header {
      values = ["connectors.${local.app_domain}"]
    }
  }

  # Webhook paths ONLY - the documented boundary is "public webhooks", not
  # "every connectors route": the mutation and /connectors/admin endpoints
  # are internal (front-api via Cloud Map + bearer auth) and must not be
  # reachable through the public listener. The public surface is exactly
  # /webhooks/* and /webhooks_router_entries/* (connectors api_server.ts).
  # Anything else on this host falls through to the listener default.
  condition {
    path_pattern {
      values = ["/webhooks/*", "/webhooks_router_entries/*"]
    }
  }

  tags = merge(local.common_tags, {
    Name  = "${local.name_prefix}-connectors-host-rule"
    Phase = "D"
  })
}

# (9) Services on the REUSED C5 cluster. desired_count 1 per service for v1
# (beta scale; F2 owns blue/green + scaling) — EXCEPT core + oauth at 2
# (#132: single-task core/oauth made every deploy/host event an availability
# gap and left zero healthy instances during a sustained dependency outage;
# static 2 chosen over autoscaling — that stays F2's scope). depends_on the
# execution-role POLICY - the C5 first-boot lesson: a task that starts
# before the secret grant propagates crash-loops on "unable to assume the
# execution role".
# desired 2 -> 1 (#275, Oct 2026, operator-approved HA stance): reverts
# the #132 static HA bump; the no-running-task alarm stays the page-on-
# death net (~4 min) and deploys self-replace. front-api already runs
# single (the precedent). Re-hydrate to 2 with the HA triggers.
resource "aws_ecs_service" "core" {
  name            = "${local.name_prefix}-core"
  cluster         = aws_ecs_cluster.main.id
  task_definition = aws_ecs_task_definition.core.arn
  desired_count   = 1

  launch_type = "FARGATE"

  network_configuration {
    subnets          = aws_subnet.private[*].id
    security_groups  = [aws_security_group.d2_app_task.id]
    assign_public_ip = false
  }

  service_registries {
    registry_arn = aws_service_discovery_service.d2["core-api"].arn
  }

  depends_on = [aws_iam_role_policy.d2_execution["core"]]

  tags = merge(local.common_tags, {
    Name  = "${local.name_prefix}-core"
    Phase = "D"
  })
}

# desired 2 -> 1 (#275, Oct 2026, operator-approved HA stance): reverts
# the #132 static HA bump; the no-running-task alarm stays the page-on-
# death net (~4 min) and deploys self-replace. front-api already runs
# single (the precedent). Re-hydrate to 2 with the HA triggers.
resource "aws_ecs_service" "oauth" {
  name            = "${local.name_prefix}-oauth"
  cluster         = aws_ecs_cluster.main.id
  task_definition = aws_ecs_task_definition.oauth.arn
  desired_count   = 1

  launch_type = "FARGATE"

  network_configuration {
    subnets          = aws_subnet.private[*].id
    security_groups  = [aws_security_group.d2_app_task.id]
    assign_public_ip = false
  }

  service_registries {
    registry_arn = aws_service_discovery_service.d2["oauth"].arn
  }

  depends_on = [aws_iam_role_policy.d2_execution["oauth"]]

  tags = merge(local.common_tags, {
    Name  = "${local.name_prefix}-oauth"
    Phase = "D"
  })
}

resource "aws_ecs_service" "connectors" {
  name            = "${local.name_prefix}-connectors"
  cluster         = aws_ecs_cluster.main.id
  task_definition = aws_ecs_task_definition.connectors.arn
  desired_count   = 1

  launch_type = "FARGATE"

  # /ready is DB-dependent (D3): give booting tasks a window before ALB
  # health can count against them (same rationale as front-api).
  health_check_grace_period_seconds = 120

  network_configuration {
    subnets          = aws_subnet.private[*].id
    security_groups  = [aws_security_group.d2_app_task.id]
    assign_public_ip = false
  }

  # Public webhook ingress (8) + the private Cloud Map name.
  load_balancer {
    target_group_arn = aws_lb_target_group.connectors.arn
    container_name   = "connectors"
    container_port   = 3002
  }

  service_registries {
    registry_arn = aws_service_discovery_service.d2["connectors"].arn
  }

  depends_on = [
    aws_iam_role_policy.d2_execution["connectors"],
    aws_lb_target_group.connectors,
  ]

  tags = merge(local.common_tags, {
    Name  = "${local.name_prefix}-connectors"
    Phase = "D"
  })
}

# (7b) connectors WORKERS (#90): the image's default CMD starts only the API
# server (start:web) - the Temporal sync workers are a SEPARATE process
# (start:worker). Without this service, document-sync workflows (Notion/
# Slack/GitHub/... activities) start (200 + workflowId) and silently never
# execute: they stay queued in Temporal. Same image, env and secret contract
# as the web task (the locals above); command override to the worker entry.
resource "aws_ecs_task_definition" "connectors_workers" {
  family                   = "${local.name_prefix}-connectors-workers"
  requires_compatibilities = ["FARGATE"]
  network_mode             = "awsvpc"
  cpu                      = 1024
  memory                   = 2048
  execution_role_arn       = aws_iam_role.d2_execution["connectors"].arn
  task_role_arn            = aws_iam_role.d2_connectors_task.arn

  runtime_platform {
    operating_system_family = "LINUX"
    cpu_architecture        = "X86_64"
  }

  container_definitions = jsonencode([
    {
      name      = "connectors-workers"
      image     = "${local.ecr_registry}/dust/connectors:latest"
      essential = true

      # Worker entry, not the API server (the image's default CMD). The npm
      # script carries its own env (USE_TEMPORAL_BUNDLES=true).
      command = ["npm", "run", "start:worker"]

      # No portMappings: worker-only (start_worker.js has no HTTP listener)
      # - same D2 decision as front-workers.

      # stop_timeout drains in-flight sync activities on deploy/stop.
      stopTimeout = 120

      # Explicit empties - the ECS API returns these normalized fields on
      # every register; omitting them in config is a perpetual drift loop
      # (#128). See temporal.tf for the sibling note.
      portMappings   = []
      mountPoints    = []
      systemControls = []
      volumesFrom    = []

      environment = local.d2_connectors_common_env

      secrets = local.d2_connectors_common_secrets

      # Trivial liveness proof for a process with no HTTP surface: pid 1
      # (node) alive = healthy. Temporal worker registration is the real
      # gate and surfaces in CW logs; D3 owns anything substantive.
      healthCheck = {
        command     = ["CMD-SHELL", "kill -0 1"]
        interval    = 30
        timeout     = 5
        retries     = 3
        startPeriod = 60
      }

      # D8: Datadog via the log_router + agent sidecar (see (4b)).
      logConfiguration = local.datadog_firelens_log["connectors-workers"]
    },
    local.datadog_agent["connectors-workers"],
    local.datadog_log_router["connectors-workers"],
  ])

  tags = merge(local.common_tags, {
    Name  = "${local.name_prefix}-connectors-workers"
    Phase = "D"
  })
}

resource "aws_ecs_service" "connectors_workers" {
  name            = "${local.name_prefix}-connectors-workers"
  cluster         = aws_ecs_cluster.main.id
  task_definition = aws_ecs_task_definition.connectors_workers.arn
  desired_count   = 1

  launch_type = "FARGATE"

  network_configuration {
    subnets          = aws_subnet.private[*].id
    security_groups  = [aws_security_group.d2_app_task.id]
    assign_public_ip = false
  }

  # Deliberately NO load_balancer and NO service_registries: worker-only
  # (front-workers precedent).

  depends_on = [aws_iam_role_policy.d2_execution["connectors"]]

  tags = merge(local.common_tags, {
    Name  = "${local.name_prefix}-connectors-workers"
    Phase = "D"
  })
}

# (7c) tika text extraction (#104): the binary-document extraction service
# (PDF/DOCX/XLSX/PPT -> text/HTML) behind Cloud Map. Every family that
# reads TEXT_EXTRACTION_URL calls ${URL}/tika/ (front-api processing + files
# tool, front-workers, connectors file pipeline). Thin upstream image
# (digest-pinned, OCR flavor - the main paths pass enableOcr=true); internal
# only (no ALB, no public route); no app secrets.
resource "aws_ecs_task_definition" "tika" {
  family                   = "${local.name_prefix}-tika"
  requires_compatibilities = ["FARGATE"]
  network_mode             = "awsvpc"
  # The FULL flavor runs tesseract for OCR; large PDFs spike heap. 4096 is
  # the 1-vCPU bracket ceiling.
  cpu                = 1024
  memory             = 4096
  execution_role_arn = aws_iam_role.d2_execution["tika"].arn
  # No task role: tika touches no AWS APIs.
  task_role_arn = null

  runtime_platform {
    operating_system_family = "LINUX"
    cpu_architecture        = "X86_64"
  }

  container_definitions = jsonencode([
    {
      name      = "tika"
      image     = "${local.ecr_registry}/dust/tika:latest"
      essential = true

      portMappings = [
        {
          containerPort = 9998
          hostPort      = 9998
          protocol      = "tcp"
        },
      ]

      # Trivial liveness (pid 1 = the JVM alive), same reasoning as the
      # workers services: no curl guaranteed in the upstream image, and
      # extraction failures surface in the CALLERS' error paths.
      healthCheck = {
        command     = ["CMD-SHELL", "kill -0 1"]
        interval    = 30
        timeout     = 5
        retries     = 3
        startPeriod = 60
      }

      # D8: Datadog via the log_router (see (4b)) - logs-only family (no
      # app secrets, no agent: upstream JVM image, nothing to trace).
      environment = []
      # Explicit empties - the ECS API returns these normalized fields on
      # every register (#128).
      mountPoints    = []
      systemControls = []
      volumesFrom    = []

      logConfiguration = local.datadog_firelens_log["tika"]
    },
    local.datadog_log_router["tika"],
  ])

  tags = merge(local.common_tags, {
    Name  = "${local.name_prefix}-tika"
    Phase = "D"
  })
}

resource "aws_ecs_service" "tika" {
  name            = "${local.name_prefix}-tika"
  cluster         = aws_ecs_cluster.main.id
  task_definition = aws_ecs_task_definition.tika.arn
  desired_count   = 1

  launch_type = "FARGATE"

  network_configuration {
    subnets          = aws_subnet.private[*].id
    security_groups  = [aws_security_group.d2_app_task.id]
    assign_public_ip = false
  }

  # Internal only: no ALB. The Cloud Map name is how callers reach it.
  service_registries {
    registry_arn = aws_service_discovery_service.d2["tika"].arn
  }

  depends_on = [aws_iam_role_policy.d2_execution["tika"]]

  tags = merge(local.common_tags, {
    Name  = "${local.name_prefix}-tika"
    Phase = "D"
  })
}

# (7d) D5 (#17): the LITELLM proxy - the OpenAI-compatible Bedrock front
# door (thin ECR build dust/litellm: pinned upstream digest + baked
# litellm/config.yaml with the 11 B2-verified ap-southeast-2 aliases).
# Internal-only like tika (no ALB, no public route): the front family's
# LiteLLMStream client reaches it at litellm.prossima.internal:4000. Bedrock
# auth = the TASK ROLE above (ECS credential chain; zero static keys); caller
# auth = the LITELLM_MASTER_KEY family secret (the same value Dust injects as
# DUST_MANAGED_LITELLM_API_KEY on the front family).
#
# Deploy ORDER is load-bearing (live incident L4, 2026-08-22): the proxy
# service must be deployed + reachable BEFORE the LiteLLM endpoint
# registrations and PREFERRED_LLM_HOST reach a production task - see the
# README D5 runbook (two-stage apply; the front-family env roll is stage C).
resource "aws_ecs_task_definition" "litellm" {
  family                   = "${local.name_prefix}-litellm"
  requires_compatibilities = ["FARGATE"]
  network_mode             = "awsvpc"
  # Asyncio passthrough proxy (no model state, no JVM) - 512/1024 is ample.
  cpu                = 512
  memory             = 1024
  execution_role_arn = aws_iam_role.d2_execution["litellm"].arn
  task_role_arn      = aws_iam_role.d2_litellm_task.arn

  runtime_platform {
    operating_system_family = "LINUX"
    cpu_architecture        = "X86_64"
  }

  container_definitions = jsonencode([
    {
      name      = "litellm"
      image     = "${local.ecr_registry}/dust/litellm:latest"
      essential = true

      portMappings = [
        {
          containerPort = 4000
          hostPort      = 4000
          protocol      = "tcp"
        },
      ]

      # Real liveness probe: /health/liveliness is the proxy's own cheap
      # endpoint (proven 200 "I'm alive!" on the local boot DoD). curl is NOT
      # guaranteed in the upstream image (the tika lesson) but python is -
      # the container IS a python app. urlopen raises (exit 1) on connection
      # refusal and on any non-2xx, so the one-liner is the whole check.
      healthCheck = {
        command     = ["CMD-SHELL", "python -c 'import urllib.request; urllib.request.urlopen(\"http://localhost:4000/health/liveliness\", timeout=3)'"]
        interval    = 30
        timeout     = 5
        retries     = 3
        startPeriod = 60
      }

      secrets = [
        { name = "LITELLM_MASTER_KEY", valueFrom = "${aws_secretsmanager_secret.d2["litellm"].arn}:LITELLM_MASTER_KEY::" },
      ]

      # D8: Datadog via the log_router (see (4b)) - logs-only family.
      # Explicit empties - the ECS API returns these normalized fields on
      # every register (#128).
      mountPoints    = []
      systemControls = []
      volumesFrom    = []

      logConfiguration = local.datadog_firelens_log["litellm"]
    },
    local.datadog_log_router["litellm"],
  ])

  tags = merge(local.common_tags, {
    Name  = "${local.name_prefix}-litellm"
    Phase = "D"
  })
}

resource "aws_ecs_service" "litellm" {
  name            = "${local.name_prefix}-litellm"
  cluster         = aws_ecs_cluster.main.id
  task_definition = aws_ecs_task_definition.litellm.arn
  desired_count   = 1

  launch_type = "FARGATE"

  network_configuration {
    subnets          = aws_subnet.private[*].id
    security_groups  = [aws_security_group.d2_app_task.id]
    assign_public_ip = false
  }

  # Internal only: no ALB. The Cloud Map name is how callers reach it.
  service_registries {
    registry_arn = aws_service_discovery_service.d2["litellm"].arn
  }

  depends_on = [aws_iam_role_policy.d2_execution["litellm"]]

  tags = merge(local.common_tags, {
    Name  = "${local.name_prefix}-litellm"
    Phase = "D"
  })
}

# (9b) Web-session sidecar (#203/#205 as amended): thin Node service
# (dust/web-session) that drives short Browserless browser sessions for
# GENERIC authenticated web fetching - per-domain cookie jars, per-site
# login-relay adapters (IREPS is the first configured site). No task role -
# it touches no AWS APIs (egress to Browserless rides the shared NAT path
# like every SaaS-calling family). The login state machine (#207) and the
# fetch/search endpoints (#208) extend this service; #205 ships the
# skeleton: /healthz (process liveness, the ECS check) and /status (a REAL
# Browserless handshake - token + proxy proof).
resource "aws_ecs_task_definition" "web_session" {
  family                   = "${local.name_prefix}-web-session"
  requires_compatibilities = ["FARGATE"]
  network_mode             = "awsvpc"

  cpu    = 256
  memory = 512

  execution_role_arn = aws_iam_role.d2_execution["web-session"].arn
  task_role_arn      = null

  runtime_platform {
    operating_system_family = "LINUX"
    cpu_architecture        = "X86_64"
  }

  container_definitions = jsonencode([
    {
      name      = "web-session"
      image     = "${local.ecr_registry}/dust/web-session:latest"
      essential = true

      portMappings = [
        {
          containerPort = 3010
          hostPort      = 3010
          protocol      = "tcp"
        },
      ]

      # Liveness only (/healthz answers without dependencies); /status is the
      # substantive Browserless handshake, deliberately NOT the ECS check -
      # a Browserless outage must not kill the task. node's fetch (node 24)
      # avoids the tika curl lesson.
      healthCheck = {
        command     = ["CMD-SHELL", "node -e \"fetch('http://localhost:3010/healthz').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))\""]
        interval    = 30
        timeout     = 5
        retries     = 3
        startPeriod = 30
      }

      # Plan-capped session budget stays under Browserless's 120000ms hard
      # kill (probe evidence 2026-09-14); the sidecar refuses boot on higher.
      environment = [
        { name = "PORT", value = "3010" },
        { name = "BROWSERLESS_SESSION_TIMEOUT_MS", value = "105000" },
        { name = "BROWSERLESS_PROXY_COUNTRY", value = "in" },
      ]

      secrets = [
        { name = "BROWSERLESS_API_KEY", valueFrom = "${aws_secretsmanager_secret.d2["web-session"].arn}:BROWSERLESS_API_KEY::" },
      ]

      # Explicit empties - the ECS API returns these normalized fields on
      # every register (#128).
      mountPoints    = []
      systemControls = []
      volumesFrom    = []

      logConfiguration = local.datadog_firelens_log["web-session"]
    },
    local.datadog_log_router["web-session"],
  ])

  tags = merge(local.common_tags, {
    Name  = "${local.name_prefix}-web-session"
    Phase = "D"
  })
}

resource "aws_ecs_service" "web_session" {
  name            = "${local.name_prefix}-web-session"
  cluster         = aws_ecs_cluster.main.id
  task_definition = aws_ecs_task_definition.web_session.arn
  desired_count   = 1

  launch_type = "FARGATE"

  network_configuration {
    subnets          = aws_subnet.private[*].id
    security_groups  = [aws_security_group.d2_app_task.id]
    assign_public_ip = false
  }

  # Internal only: no ALB. The Cloud Map name is how the front family
  # reaches it (the SG self-rule for 3010 is in (5)).
  service_registries {
    registry_arn = aws_service_discovery_service.d2["web-session"].arn
  }

  depends_on = [aws_iam_role_policy.d2_execution["web-session"]]

  tags = merge(local.common_tags, {
    Name  = "${local.name_prefix}-web-session"
    Phase = "D"
  })
}

# (10) front family task definitions. front-api and front-workers are TWO
# images (two ECR repos, two baked CMDs from the same Dockerfile) sharing ONE
# secret and ONE env contract - a local keeps them in lockstep.
#
# HOSTNAME=0.0.0.0 is MANDATORY on front-api: server.ts defaults to
# "localhost" and Docker would otherwise inject the container-id hostname;
# the ALB target health check would never connect.
#
# DB_SSL / CORE_DB_TLS are deliberately UNSET: their defaults are
# TLS-required (RDS force_ssl=1); the "disable" values are local-docker
# only (tools/process-compose.yaml) and must never ship in a task def.
# S3_PUBLIC_BASE_URL is SET below to the C7 delivery origin
# (local.public_urls.assets - CloudFront+OAC, cloudfront.tf); the merged
# #81 signed-URL fallback covers an unset/misconfigured value.
locals {
  d2_front_common_env = concat(
    [
      { name = "NODE_ENV", value = "production" },
      { name = "STORAGE_BACKEND", value = "s3" },
      # Browserless (#182): the smart-scrape strategy chain (fetch → proxy →
      # browser) plus screenshot rendering needs more than the 30s code
      # default on slow sites - the ireps.gov.in screenshot leg measured
      # 31.7s live (408 at exactly the default budget, 200 at 90s). The
      # abort budget is 4x this value, so 90s keeps the escalation chain
      # un-cut while bounding the wait.
      { name = "BROWSERLESS_ATTEMPT_TIMEOUT_MS", value = "90000" },
      # C7 (#50): public-asset delivery origin (CloudFront + OAC in front of
      # the C6 uploads bucket - local.public_urls.assets, cloudfront.tf).
      # The avatar serializers' publicUrl() returns URLs off this base; when
      # it is unset/misconfigured the #81 code half degrades to signed URLs
      # instead of 500ing (env-check lists it warn-only for the same
      # reason). The front-migrate mirror below inherits it harmlessly
      # (migrations never call publicUrl()).
      { name = "S3_PUBLIC_BASE_URL", value = local.public_urls.assets },
      # Fork migration (2026-11-02): getDustAPIConfig() defaults to the
      # upstream SaaS constant PRODUCTION_DUST_API (https://dust.tt) when
      # DUST_PROD_API is unset - every internal self-API caller (toolsets
      # list/enable, skill lookups) authenticated against dust.tt with this
      # deployment's system key and drew 401 "API key provided is invalid or
      # disabled" on every call (live-pinned: the same system key + route
      # against THIS url returns 200). Point the self-API home.
      { name = "DUST_PROD_API", value = local.public_urls.api },
      # E6 FLIP (2026-09-30): DISABLE_SANDBOX_TOOLS=true was REMOVED here in
      # the same task-def apply + front roll that set EGRESS_PROXY_HOST
      # below - the code default (sandbox tools enabled) went live together
      # with the AWS egress endpoint, so tools never appear while egress
      # setup would fail per use. Rollback of the flip = re-add the disable
      # entry AND unset EGRESS_PROXY_HOST in one apply + re-roll.
      # Binary-document text extraction (#104): the tika service on Cloud
      # Map (the TextExtraction client calls ${URL}/tika/). Shared by
      # front-api (processing + files tool) and front-workers.
      { name = "TEXT_EXTRACTION_URL", value = local.cloudmap.tika },
      # node-redis defaults rejectUnauthorized=true and ElastiCache certs
      # chain to the Amazon roots (NOT in Node's trust store) - without a
      # CA, every rediss:// command fails at handshake (redis_tls.ts). The
      # roots are public material (certs/amazon-root-cas.pem, extracted
      # from the system Mozilla store; CA1 sha256 8E:C D... - full fingerprint in certs/README
      # the official global bundle).
      { name = "REDIS_TLS_CA", value = file("${path.module}/certs/amazon-root-cas.pem") },
      { name = "AWS_REGION", value = var.region },
      # E5 (#25): the pod-state litestream session needs the foundation CMK in
      # its session policy or every PutObject to the SSE-KMS private-uploads
      # bucket dies in the intersection (E1 battery lesson) — replication
      # would be list-only. Plain non-secret ARN, not an IAM change; E4
      # deferred the KMS wiring to the first S3-path consumer (this).
      { name = "DUST_SANDBOX_STORAGE_KMS_KEY_ARN", value = aws_kms_key.foundation.arn },
      # REGION (app-level union; D6 set it to the honest AWS region) is NOT
      # AWS_REGION: getCurrentRegion() (front/lib/api/regions/config.ts)
      # reads it with NO fallback and throws - it is on the login-callback
      # and LLM paths, so tasks pass shallow health checks while login/chat
      # 500 without it. The connectors family keeps the GCP value (its
      # REGION is a webhook-router sharding key; D6 follow-up owns that
      # flip). Code tolerates both values - rollback is this one local.
      { name = "REGION", value = local.front_region },
      { name = "ELASTICSEARCH_URL", value = "https://${aws_opensearch_domain.app.endpoint}" },
      { name = "ELASTICSEARCH_USERNAME", value = var.opensearch_master_username },
      # WorkOS plain config (public values, stable - not secret material):
      # SESSION_COOKIE_DOMAIN is PROD-FATAL when absent (the getter throws
      # outside dev; read on the login callback [action].ts:506 + logout
      # :699) - leading dot so the session cookie spans subdomains (share
      # frames read it, frame_session.ts). API_HOSTNAME overrides Dust's
      # own default "auth-api.dust.tt" proxy with the real WorkOS API host.
      { name = "WORKOS_SESSION_COOKIE_DOMAIN", value = ".${local.app_domain}" },
      { name = "WORKOS_API_HOSTNAME", value = "api.workos.com" },
      # VIZ_PUBLIC_URL: read by getVizPublicUrl() (config.ts:419, THROWS when
      # unset) on the post-login auth-context endpoint - without it the app
      # cannot load the workspace. No viz service is deployed at D2; the
      # placeholder origin keeps the getter satisfied - screenshot/chart/PDF
      # rendering (the only real viz callers) fails per-use until one exists.
      { name = "VIZ_PUBLIC_URL", value = local.public_urls.app },
      { name = "NEXT_PUBLIC_DUST_API_URL", value = local.public_urls.api },
      # REMOVED-IN-EFFECT (spec #333): the Stripe credit-purchase PRICE id
      # override (spec #251) was never added - the pack flow left Stripe
      # before activation; no entry exists and none will. The Razorpay rail
      # needs no price-id env (amounts come from the pack catalog).
      { name = "NEXT_PUBLIC_DUST_APP_URL", value = local.public_urls.app },
      { name = "NEXT_PUBLIC_DUST_STATIC_WEBSITE_URL", value = local.public_urls.app },
      # DUST_CLIENT_FACING_URL: front/lib/api/mcp_server/urls.ts reads it via
      # the THROWING getEnvVariable at MODULE LOAD (MCP URL construction) -
      # without it front-api exits(1) before env-check even reports. Same
      # origin as NEXT_PUBLIC_DUST_APP_URL (the client-facing app).
      { name = "DUST_CLIENT_FACING_URL", value = local.public_urls.app },
      { name = "CORE_API", value = local.cloudmap.core },
      { name = "CONNECTORS_API", value = local.cloudmap.connectors },
      { name = "OAUTH_API", value = local.cloudmap.oauth },
      # Web-session sidecar (#203/#205): getWebSessionBaseUrl()
      # (front/lib/api/config.ts) reads this - the web_session internal MCP
      # server's tools call the sidecar at this origin. The value equals the
      # getter's code default, so the front revisions this entry creates are
      # behavior-neutral; it exists so the origin flows from TF like every
      # sibling endpoint instead of a hardcoded cross-workspace default.
      { name = "WEB_SESSION_BASE_URL", value = local.cloudmap.web_session },
      # Egress proxy (E6, #26): the sandbox egress forwarder's JWT secret
      # rides the front family secret (EGRESS_PROXY_JWT_SECRET below); this
      # env points the best-effort /invalidate-policy cache busts at the
      # proxy's Cloud Map name (getEgressProxyInternalUrl).
      { name = "EGRESS_PROXY_INTERNAL_URL", value = local.cloudmap.egress_proxy },
      # THE E6 FLIP (2026-09-30, post-battery): new sandboxes route their
      # agent-proxied egress through the AWS-hosted proxy. Battery-proven
      # first (direct NLB probes + a real sandbox under the edited allowlist
      # - evidence on #26); GCP entries stay in the network policy until the
      # post-soak decommission. Rollback = remove this entry + re-add
      # DISABLE_SANDBOX_TOOLS in one apply + re-roll.
      { name = "EGRESS_PROXY_HOST", value = local.egress_hostname },
      # GitHub App slug (first wired OAuth provider, per the D2-7 procedure
      # in the file header): getOAuthGithubApp() builds the connector's
      # install URL github.com/apps/<slug>/installations/new (front/lib/
      # api/oauth/providers/github.ts). Public by design - the slug appears
      # in every install URL users visit; the app's client ID + private key
      # ride the oauth family secret (oauth task def). Lazy getter: an
      # absent slug 500s only the GitHub setup route, never boot.
      { name = "OAUTH_GITHUB_APP", value = "prossimaai-uday" },
      # platform_actions GitHub App slug (getOAuthGithubAppPlatformActions -
      # the assistant's write-tools flow builds github.com/apps/<slug>/
      # installations/new). Same public-slug contract as above; a second app
      # so the data-source app stays read-only.
      { name = "OAUTH_GITHUB_APP_PLATFORM_ACTIONS", value = "prossimaai-uday-capabilities" },
      # Google Drive (2026-09-08): the Picker key is a PUBLIC browser key the
      # folder-selection UI loads (front-api /google_drive/picker_token) -
      # safe as a TF literal ONLY with the Google-console REFERRER
      # RESTRICTION applied to the key (an operator-side setting nothing
      # here enforces; do not copy this pattern for an unrestricted key).
      # The Drive client ID + client secret ride the SECRETS instead (front
      # family here + oauth family, both resolved from the one
      # .env.aws-prod-gdrive.local operator file - the pair can never
      # diverge); both are lazy getters: absent values 500 the Drive
      # setup/picker routes only, never boot.
      { name = "GOOGLE_DRIVE_PICKER_API_KEY", value = "AIzaSyC2ujFHTJFnFNcpcy7E3kyXERze6imNU_Q" },
      { name = "TEMPORAL_ADDRESS", value = local.temporal_address_dns },
      { name = "TEMPORAL_MTLS", value = "off" },
      { name = "TEMPORAL_NAMESPACE", value = "default" },
      { name = "TEMPORAL_AGENT_NAMESPACE", value = "default" },
      { name = "TEMPORAL_CONNECTORS_NAMESPACE", value = "default" },
      { name = "TEMPORAL_RELOCATION_NAMESPACE", value = "default" },
      # D5 (#17): Bedrock-default routing. ORDER IS LOAD-BEARING (incident
      # L4, 2026-08-22): a registered-but-unreachable LiteLLM endpoint WINS
      # the region sort (Mistral Large's litellm twin is GLOBAL = the
      # preferred region, its native twin is EUROPE) - so these two entries
      # may only reach a production task AFTER the litellm service is
      # deployed + smoke-verified (README D5 stage C enforces this; the
      # endpoint registrations ride the front images, which only serve new
      # traffic at the same stage-C roll). The sort's native fallback needs
      # NO code: with the proxy down, requests fail - the runbook's rollback
      # is unsetting PREFERRED_LLM_HOST AND re-registering (or stopping the
      # proxy task), never one alone. front-migrate inherits both
      # harmlessly (migrations never call LLMs).
      { name = "LITELLM_BASE_URL", value = "${local.cloudmap.litellm}/v1" },
      { name = "PREFERRED_LLM_HOST", value = "litellm" },
      # SendGrid transactional email (2026-09-15): the three DYNAMIC
      # template IDs (d-… public identifiers - NOT secret material, so
      # plain env like WORKOS_API_HOSTNAME, not the secrets payload; the
      # API key rides the front family secret instead). The getters
      # (getGenericEmailTemplate / getInvitationEmailTemplate /
      # getInvitationReminderEmailTemplate, config.ts) THROW when absent -
      # lazy: absent values 500 the invitation/email-send paths only,
      # never boot. Template variables contract (email.ts/invitation.ts):
      # generic = subject/body/buttonLabel/buttonUrl, invitation =
      # inviterName/workspaceName/inviteLink, reminder =
      # workspaceName/inviteLink. IDs are stable per SendGrid template;
      # replacing one in the SendGrid UI means editing this value + a
      # targeted apply + front roll.
      { name = "SENDGRID_GENERIC_EMAIL_TEMPLATE_ID", value = "d-bbf7a4c8f2464a9fbc8aba8721de6703" },
      { name = "SENDGRID_INVITATION_EMAIL_TEMPLATE_ID", value = "d-a4f201ce92774d6884e3f9dc1069b555" },
      { name = "SENDGRID_INVITATION_REMINDER_EMAIL_TEMPLATE_ID", value = "d-00d9b519081a4f8398644e634d767b08" },
    ],
    # The 9 app buckets via the C6 purpose->env-var pair (zipmap contract -
    # app_bucket_names x app_bucket_env_vars outputs mirror this).
    [for purpose, env_var in local.app_buckets : { name = env_var, value = aws_s3_bucket.app[purpose].id }],
  )

  d2_front_common_secrets = [
    { name = "FRONT_DATABASE_URI", valueFrom = "${aws_secretsmanager_secret.d2["front"].arn}:FRONT_DATABASE_URI::" },
    { name = "FRONT_DATABASE_READ_REPLICA_URI", valueFrom = "${aws_secretsmanager_secret.d2["front"].arn}:FRONT_DATABASE_READ_REPLICA_URI::" },
    { name = "CONNECTORS_DATABASE_URI", valueFrom = "${aws_secretsmanager_secret.d2["front"].arn}:CONNECTORS_DATABASE_URI::" },
    { name = "CONNECTORS_DATABASE_READ_REPLICA_URI", valueFrom = "${aws_secretsmanager_secret.d2["front"].arn}:CONNECTORS_DATABASE_READ_REPLICA_URI::" },
    { name = "CORE_DATABASE_URI", valueFrom = "${aws_secretsmanager_secret.d2["front"].arn}:CORE_DATABASE_URI::" },
    { name = "CORE_DATABASE_READ_REPLICA_URI", valueFrom = "${aws_secretsmanager_secret.d2["front"].arn}:CORE_DATABASE_READ_REPLICA_URI::" },
    { name = "REDIS_URI", valueFrom = "${aws_secretsmanager_secret.d2["front"].arn}:REDIS_URI::" },
    { name = "REDIS_CACHE_URI", valueFrom = "${aws_secretsmanager_secret.d2["front"].arn}:REDIS_CACHE_URI::" },
    { name = "ELASTICSEARCH_PASSWORD", valueFrom = "${aws_secretsmanager_secret.d2["front"].arn}:ELASTICSEARCH_PASSWORD::" },
    { name = "WORKOS_API_KEY", valueFrom = "${aws_secretsmanager_secret.d2["front"].arn}:WORKOS_API_KEY::" },
    { name = "WORKOS_CLIENT_ID", valueFrom = "${aws_secretsmanager_secret.d2["front"].arn}:WORKOS_CLIENT_ID::" },
    { name = "WORKOS_ISSUER_URL", valueFrom = "${aws_secretsmanager_secret.d2["front"].arn}:WORKOS_ISSUER_URL::" },
    { name = "WORKOS_AUTHKIT_DOMAIN", valueFrom = "${aws_secretsmanager_secret.d2["front"].arn}:WORKOS_AUTHKIT_DOMAIN::" },
    { name = "WORKOS_ENVIRONMENT_ID", valueFrom = "${aws_secretsmanager_secret.d2["front"].arn}:WORKOS_ENVIRONMENT_ID::" },
    { name = "WORKOS_COOKIE_PASSWORD", valueFrom = "${aws_secretsmanager_secret.d2["front"].arn}:WORKOS_COOKIE_PASSWORD::" },
    # WorkOS webhook/action secrets - lazily required (their routes 500 when
    # absent), so they ride the REQUIRED population contract like the rest:
    # WEBHOOK/ACTION_SECRET are operator-generated hex embedded in the URLs
    # registered with WorkOS; the two SIGNING secrets come from the WorkOS
    # dashboard (webhook endpoint / actions). See the .example file.
    { name = "WORKOS_WEBHOOK_SECRET", valueFrom = "${aws_secretsmanager_secret.d2["front"].arn}:WORKOS_WEBHOOK_SECRET::" },
    { name = "WORKOS_WEBHOOK_SIGNING_SECRET", valueFrom = "${aws_secretsmanager_secret.d2["front"].arn}:WORKOS_WEBHOOK_SIGNING_SECRET::" },
    { name = "WORKOS_ACTION_SECRET", valueFrom = "${aws_secretsmanager_secret.d2["front"].arn}:WORKOS_ACTION_SECRET::" },
    { name = "WORKOS_ACTION_SIGNING_SECRET", valueFrom = "${aws_secretsmanager_secret.d2["front"].arn}:WORKOS_ACTION_SIGNING_SECRET::" },
    { name = "DUST_CONNECTORS_SECRET", valueFrom = "${aws_secretsmanager_secret.d2["front"].arn}:DUST_CONNECTORS_SECRET::" },
    { name = "DUST_CONNECTORS_WEBHOOKS_SECRET", valueFrom = "${aws_secretsmanager_secret.d2["front"].arn}:DUST_CONNECTORS_WEBHOOKS_SECRET::" },
    { name = "E2B_API_KEY", valueFrom = "${aws_secretsmanager_secret.d2["front"].arn}:E2B_API_KEY::" },
    { name = "DUST_MANAGED_DEEPSEEK_API_KEY", valueFrom = "${aws_secretsmanager_secret.d2["front"].arn}:DUST_MANAGED_DEEPSEEK_API_KEY::" },
    # D5 (#17): the Dust-side LiteLLM proxy master key (same value as the
    # litellm family's LITELLM_MASTER_KEY). The LiteLLMStream client sends
    # it as the proxy's bearer key (LITELLM_API_KEY credential).
    { name = "DUST_MANAGED_LITELLM_API_KEY", valueFrom = "${aws_secretsmanager_secret.d2["front"].arn}:DUST_MANAGED_LITELLM_API_KEY::" },
    # E6 (#26): the sandbox egress JWT secret - front MINTS the sandbox
    # egress tokens (mintEgressJwt) and the egress-proxy family validates
    # them; ONE source value in .env.aws-prod-d2.local feeds both payload
    # keys so the pair cannot diverge (DUST_MANAGED_BROWSERLESS_API_KEY
    # precedent). Populate BEFORE the task-def apply: a missing key fails
    # the front tasks at secret resolution (the loud bootstrap gate).
    { name = "EGRESS_PROXY_JWT_SECRET", valueFrom = "${aws_secretsmanager_secret.d2["front"].arn}:EGRESS_PROXY_JWT_SECRET::" },
    # Novu: the @novu/framework Client in routes/novu/index.ts reads
    # NOVU_SECRET_KEY at MODULE LOAD (MissingSecretKeyError -> exit 1 if
    # absent - found live at first boot). The value may be a stand-in while
    # notifications are unused; the env must simply EXIST.
    { name = "NOVU_SECRET_KEY", valueFrom = "${aws_secretsmanager_secret.d2["front"].arn}:NOVU_SECRET_KEY::" },
    # W2 (#108) first-use-500 fix: three self-generatable pure secrets
    # (openssl rand -hex 32) whose features are core-adjacent - workspace
    # Dust App Secrets (encryption.ts), internal MCP server credentials,
    # workspace invite tokens. Elected KEEP 2026-08-26; wiring makes them
    # resolve at start instead of throwing at first use (audit F7).
    { name = "DUST_DEVELOPERS_SECRETS_SECRET", valueFrom = "${aws_secretsmanager_secret.d2["front"].arn}:DUST_DEVELOPERS_SECRETS_SECRET::" },
    { name = "DUST_MCP_SERVER_CREDENTIALS_SECRET", valueFrom = "${aws_secretsmanager_secret.d2["front"].arn}:DUST_MCP_SERVER_CREDENTIALS_SECRET::" },
    { name = "DUST_INVITE_TOKEN_SECRET", valueFrom = "${aws_secretsmanager_secret.d2["front"].arn}:DUST_INVITE_TOKEN_SECRET::" },
    # Google Drive OAuth client ID (2026-09-08, review round 1): builds the
    # consent URL. A public value, but PAIRED with the oauth family's Drive
    # client secret - both families resolve from the ONE gdrive operator
    # file via the populate script, so recreating the Google OAuth client
    # updates both sides together (WORKOS_CLIENT_ID precedent; the PR-1 TF
    # literal was the divergence hazard this replaces).
    { name = "OAUTH_GOOGLE_DRIVE_CLIENT_ID", valueFrom = "${aws_secretsmanager_secret.d2["front"].arn}:OAUTH_GOOGLE_DRIVE_CLIENT_ID::" },
    # Browserless (#182): the webbrowser tool's browser-based browse
    # provider (smart-scrape). Present => browserless becomes the DEFAULT
    # browse provider (a workspace metadata override and the
    # global_disable_browserless kill-switch still win). The REAL token must
    # be populated BEFORE this binding goes live: an absent value fails the
    # task at secret resolution (the intended loud bootstrap gate), while a
    # stand-in value flips every browse to browserless and 401s per-URL.
    # Optional endpoint override BROWSERLESS_BASE_URL is deliberately NOT
    # set here (the code defaults to production-sfo.browserless.io); add a
    # plain d2_front_common_env entry only when pointing elsewhere.
    { name = "DUST_MANAGED_BROWSERLESS_API_KEY", valueFrom = "${aws_secretsmanager_secret.d2["front"].arn}:DUST_MANAGED_BROWSERLESS_API_KEY::" },
    # Firecrawl (2026-11-02): the websearch tool's DEFAULT search provider
    # (workspace metadata webSearchProvider unset -> "firecrawl" in
    # web_search_browse/tools/index.ts). Present => agent web search works;
    # absent => every websearch call errors "a DUST_MANAGED_FIRECRAWL_API_KEY
    # is required" (websearch.ts - 23/23 recorded searches failed on the
    # missing key before staging). REQUIRED by the shared-local contract:
    # front-migrate resolves it too, so populate BEFORE the task-def apply
    # (the SendGrid precedent - absent key fails the D4 gate, blocking every
    # deploy, not just front rolls).
    { name = "DUST_MANAGED_FIRECRAWL_API_KEY", valueFrom = "${aws_secretsmanager_secret.d2["front"].arn}:DUST_MANAGED_FIRECRAWL_API_KEY::" },
    # SendGrid transactional email (2026-09-15): the Web API key (Mail Send
    # scope only - created Restricted in the operator's SendGrid account).
    # getSgMailClient() resolves it lazily on first send (email.ts), so an
    # absent value 500s the email paths only, never boot; REQUIRED here
    # because this block references it (check_d2_secret_contract.sh) - the
    # task would fail AT START on an absent payload key, which is the
    # intended loud gate (front-migrate shares these locals, so an
    # unpopulated key also fails the D4 pre-deploy gate - blocking every
    # deploy, not just front rolls: populate before the task-def apply).
    # The three SENDGRID_*_TEMPLATE_ID companions ride
    # PLAIN env (d2_front_common_env - public identifiers, not secrets).
    { name = "SENDGRID_API_KEY", valueFrom = "${aws_secretsmanager_secret.d2["front"].arn}:SENDGRID_API_KEY::" },
    # Razorpay (spec #333, prepaid credit packs): payment-link creation +
    # webhook signature verification. Populate BEFORE the task-def apply -
    # referenced-but-absent keys fail the task at start (the intended loud
    # gate; shared with front-migrate, so the D4 pre-deploy gate blocks too).
    # The Stripe pair this block used to carry is gone with the Stripe rail
    # (#278's stand-in era ends).
    # Staging sequence (#339): the drill window stages the Razorpay TEST
    # keys here (rzp_test_... - env_check flags them warn-only, which is the
    # drill's expected boot signal); LIVE keys (rzp_live_...) replace them
    # at go-live - a rzp_test value surviving to go-live is the failure
    # mode the env_check probe exists to surface.
    { name = "RAZORPAY_KEY_ID", valueFrom = "${aws_secretsmanager_secret.d2["front"].arn}:RAZORPAY_KEY_ID::" },
    { name = "RAZORPAY_KEY_SECRET", valueFrom = "${aws_secretsmanager_secret.d2["front"].arn}:RAZORPAY_KEY_SECRET::" },
    { name = "RAZORPAY_WEBHOOK_SECRET", valueFrom = "${aws_secretsmanager_secret.d2["front"].arn}:RAZORPAY_WEBHOOK_SECRET::" },
  ]
}

resource "aws_ecs_task_definition" "front_api" {
  family                   = "${local.name_prefix}-front-api"
  requires_compatibilities = ["FARGATE"]
  network_mode             = "awsvpc"
  cpu                      = 1024
  memory                   = 2048
  execution_role_arn       = aws_iam_role.d2_execution["front"].arn
  # front-api's S3 storage backend (uploads, tables, traces, ...) rides the
  # C6 front_task_s3 policy.
  task_role_arn = aws_iam_role.d2_front_task.arn

  runtime_platform {
    operating_system_family = "LINUX"
    cpu_architecture        = "X86_64"
  }

  container_definitions = jsonencode([
    {
      name      = "front-api"
      image     = "${local.ecr_registry}/dust/front-api:latest"
      essential = true

      portMappings = [
        {
          containerPort = 3000
          hostPort      = 3000
          protocol      = "tcp"
        },
      ]

      # stop_timeout 120 = the ECS max; <= the TG's 300s deregistration
      # delay (the SSE drain window). The SIGTERM -> markShuttingDown()
      # wiring in front-api/server.ts flips /api/healthz/ready to 503 so
      # the ALB pulls the target at drain start (the alb.tf D2 contract).
      stopTimeout = 120

      # D8: DD tracer activation - the D4-hardened lazy tracer loads dd-trace
      # exactly when DD_API_KEY is present (see (4b) datadog_tracer_secret).
      # DD_ENV/DD_SERVICE tag traces; the agent sidecar in this same task
      # receives them on localhost:8126 (awsvpc shares the network namespace).
      environment = concat(
        [
          { name = "PORT", value = "3000" },
          { name = "HOSTNAME", value = "0.0.0.0" },
          { name = "DD_ENV", value = "production" },
          { name = "DD_SERVICE", value = "front-api" },
        ],
        local.d2_front_common_env,
      )

      secrets = concat(local.d2_front_common_secrets, [local.datadog_tracer_secret])

      # D8: Datadog via the log_router + agent sidecar (see (4b)).
      # Explicit empties - the ECS API returns these normalized fields on
      # every register (#128).
      mountPoints    = []
      systemControls = []
      volumesFrom    = []

      logConfiguration = local.datadog_firelens_log["front-api"]
    },
    local.datadog_agent["front-api"],
    local.datadog_log_router["front-api"],
  ])

  tags = merge(local.common_tags, {
    Name  = "${local.name_prefix}-front-api"
    Phase = "D"
  })
}

resource "aws_ecs_task_definition" "front_workers" {
  family                   = "${local.name_prefix}-front-workers"
  requires_compatibilities = ["FARGATE"]
  network_mode             = "awsvpc"
  cpu                      = 1024
  # 4096 (was 2048): ~30 Temporal workers in ONE Node process OOM-looped at
  # 2048 (live exit-137 cycles 2026-08-22, audit L2). 4096 is the ceiling of
  # Fargate's 1-vCPU bracket; NODE_OPTIONS below caps the V8 heap at 3072 so
  # ~1GB stays for native/stack/buffers.
  memory             = 4096
  execution_role_arn = aws_iam_role.d2_execution["front"].arn
  # Workers move bucket data (upsert queue, traces) - same C6 policy.
  task_role_arn = aws_iam_role.d2_front_task.arn

  runtime_platform {
    operating_system_family = "LINUX"
    cpu_architecture        = "X86_64"
  }

  container_definitions = jsonencode([
    {
      name      = "front-workers"
      image     = "${local.ecr_registry}/dust/front-workers:latest"
      essential = true

      # No portMappings: worker-only (start_worker.js has no HTTP listener)
      # - the D2 decision (tickets doc): workers gate on container health,
      # never an ALB probe.

      # stop_timeout drains in-flight workflow activities on deploy/stop.
      stopTimeout = 120

      # Worker-only heap ceiling for the 4096 MB task: one Node process
      # hosts ~30 Temporal workers; without a cap V8 grows toward the
      # container limit and the OOM killer interrupts in-flight workflow
      # activities (audit L2). NOT on front-api (its own sizing).
      environment = concat(
        local.d2_front_common_env,
        [
          { name = "NODE_OPTIONS", value = "--max-old-space-size=3072" },
          # D8: DD tracer activation (see front-api's note + (4b)).
          { name = "DD_ENV", value = "production" },
          { name = "DD_SERVICE", value = "front-workers" },
        ]
      )

      secrets = concat(local.d2_front_common_secrets, [local.datadog_tracer_secret])

      # Trivial liveness proof for a process with no HTTP surface: pid 1
      # (node) alive = healthy. Temporal worker registration is the real
      # gate and surfaces in CW logs; D3 owns anything substantive.
      healthCheck = {
        command     = ["CMD-SHELL", "kill -0 1"]
        interval    = 30
        timeout     = 5
        retries     = 3
        startPeriod = 60
      }

      # D8: Datadog via the log_router + agent sidecar (see (4b)).
      # Explicit empties - the ECS API returns these normalized fields on
      # every register (#128).
      mountPoints    = []
      systemControls = []
      volumesFrom    = []

      logConfiguration = local.datadog_firelens_log["front-workers"]
    },
    local.datadog_agent["front-workers"],
    local.datadog_log_router["front-workers"],
  ])

  tags = merge(local.common_tags, {
    Name  = "${local.name_prefix}-front-workers"
    Phase = "D"
  })
}

# (11) front services. front-api registers into the D1 TG (the piece that
# turns the ALB's 503 into 200); workers run headless.
resource "aws_ecs_service" "front_api" {
  name            = "${local.name_prefix}-front-api"
  cluster         = aws_ecs_cluster.main.id
  task_definition = aws_ecs_task_definition.front_api.arn
  desired_count   = 1

  launch_type = "FARGATE"

  # The D1 health-check contract (alb.tf): the TG probes the SHALLOW
  # /api/healthz/ready (checks nothing by design); grace 120s covers boot +
  # the 3x30s healthy threshold so a slow first probe does not kill the
  # deploy. Deploy verification asserts /api/healthz/startup -> 200
  # separately (README D2 runbook). (Argument renamed ..._seconds in AWS
  # provider v6.21's ecs_service rework.)
  health_check_grace_period_seconds = 120

  network_configuration {
    subnets          = aws_subnet.private[*].id
    security_groups  = [aws_security_group.d2_app_task.id]
    assign_public_ip = false
  }

  load_balancer {
    target_group_arn = aws_lb_target_group.front_api.arn
    container_name   = "front-api"
    container_port   = 3000
  }

  service_registries {
    registry_arn = aws_service_discovery_service.d2["front-api"].arn
  }

  depends_on = [
    aws_iam_role_policy.d2_execution["front"],
    aws_lb_target_group.front_api,
  ]

  tags = merge(local.common_tags, {
    Name  = "${local.name_prefix}-front-api"
    Phase = "D"
  })
}

resource "aws_ecs_service" "front_workers" {
  name            = "${local.name_prefix}-front-workers"
  cluster         = aws_ecs_cluster.main.id
  task_definition = aws_ecs_task_definition.front_workers.arn
  desired_count   = 1

  launch_type = "FARGATE"

  network_configuration {
    subnets          = aws_subnet.private[*].id
    security_groups  = [aws_security_group.d2_app_task.id]
    assign_public_ip = false
  }

  # Deliberately NO load_balancer and NO service_registries: worker-only.

  depends_on = [aws_iam_role_policy.d2_execution["front"]]

  tags = merge(local.common_tags, {
    Name  = "${local.name_prefix}-front-workers"
    Phase = "D"
  })
}

# (10) D4 migration run-task families (#16): the pre-deploy migration gate.
# RUN-TASK ONLY task defs (no services): scripts/deploy_gate.sh starts them
# with `aws ecs run-task` BEFORE any service roll, polls to STOPPED, and a
# non-zero container exit BLOCKS the deploy (DoD). Post-deploy migrations run
# the same families with a --overrides command swap after the new code is
# live (deploy_gate.sh post-deploy).
#
# Why these images: the runners are already inside the app images - the
# front-workers image ships node + psql + dist/migrate.js + migrations/
# (front.Dockerfile), the connectors image likewise (connectors.Dockerfile),
# and core ships /usr/local/bin/init_db (core.Dockerfile). env/secrets MIRROR
# the service task defs (same locals): the migrate bundle's import graph is
# the service's, so anything module-load-required must be present exactly as
# in the service. Logs reuse the parent family's group with a `migrate`
# stream prefix - the execution roles already write those groups; ZERO new
# IAM roles, ONE policy edit (core +oauth secret, see (4)).
resource "aws_ecs_task_definition" "core_migrate" {
  family                   = "${local.name_prefix}-core-migrate"
  requires_compatibilities = ["FARGATE"]
  network_mode             = "awsvpc"
  cpu                      = 256
  memory                   = 512
  execution_role_arn       = aws_iam_role.d2_execution["core"].arn

  runtime_platform {
    operating_system_family = "LINUX"
    cpu_architecture        = "X86_64"
  }

  container_definitions = jsonencode([
    {
      name      = "core-migrate"
      image     = "${local.ecr_registry}/dust/core:latest"
      essential = true

      # init_db creates both stores' tables (idempotent IF NOT EXISTS) and -
      # since D4 - fails LOUDLY (non-zero exit) when either DSN is missing.
      # No Qdrant-CA wrapper needed: init_db touches only the two Postgres
      # stores. Deliberately NO task role (init_db calls no AWS APIs).
      command = ["init_db"]

      environment = [{ name = "RUST_LOG", value = "info" }]

      # CORE_* from the core secret, OAUTH_* from the oauth family secret
      # (the D4 policy edit in (4) grants the core execution role exactly
      # that one extra key).
      secrets = [
        { name = "CORE_DATABASE_URI", valueFrom = "${aws_secretsmanager_secret.d2["core"].arn}:CORE_DATABASE_URI::" },
        { name = "OAUTH_DATABASE_URI", valueFrom = "${aws_secretsmanager_secret.d2["oauth"].arn}:OAUTH_DATABASE_URI::" },
      ]

      logConfiguration = {
        logDriver = "awslogs"
        options = {
          awslogs-group         = aws_cloudwatch_log_group.d2["core"].name
          awslogs-region        = var.region
          awslogs-stream-prefix = "migrate"
        }
      }
    },
  ])

  tags = merge(local.common_tags, {
    Name  = "${local.name_prefix}-core-migrate"
    Phase = "D"
  })
}

resource "aws_ecs_task_definition" "connectors_migrate" {
  family                   = "${local.name_prefix}-connectors-migrate"
  requires_compatibilities = ["FARGATE"]
  network_mode             = "awsvpc"
  cpu                      = 256
  memory                   = 512
  execution_role_arn       = aws_iam_role.d2_execution["connectors"].arn

  runtime_platform {
    operating_system_family = "LINUX"
    cpu_architecture        = "X86_64"
  }

  container_definitions = jsonencode([
    {
      name      = "connectors-migrate"
      image     = "${local.ecr_registry}/dust/connectors:latest"
      essential = true

      # The image's WORKDIR is /app/connectors: esbuild bundles
      # scripts/migrate.ts to dist/migrate.js and the runner shells out to
      # psql (installed in the image). No task role: migrations touch only
      # the database (the D0 S3 policy belongs to the serving tasks).
      command = ["node", "dist/migrate.js", "--command", "pre-deploy", "--execute"]

      environment = local.d2_connectors_common_env
      secrets     = local.d2_connectors_common_secrets

      logConfiguration = {
        logDriver = "awslogs"
        options = {
          awslogs-group         = aws_cloudwatch_log_group.d2["connectors"].name
          awslogs-region        = var.region
          awslogs-stream-prefix = "migrate"
        }
      }
    },
  ])

  tags = merge(local.common_tags, {
    Name  = "${local.name_prefix}-connectors-migrate"
    Phase = "D"
  })
}

resource "aws_ecs_task_definition" "front_migrate" {
  family                   = "${local.name_prefix}-front-migrate"
  requires_compatibilities = ["FARGATE"]
  network_mode             = "awsvpc"
  cpu                      = 512
  memory                   = 1024
  execution_role_arn       = aws_iam_role.d2_execution["front"].arn

  runtime_platform {
    operating_system_family = "LINUX"
    cpu_architecture        = "X86_64"
  }

  container_definitions = jsonencode([
    {
      name      = "front-migrate"
      image     = "${local.ecr_registry}/dust/front-workers:latest"
      essential = true

      # The front-WORKERS image (not front-api): it carries the front
      # workspace's dist/migrate.js + front/migrations/ + psql with WORKDIR
      # /app/front (front.Dockerfile). 57 pre-deploy SQL files vs
      # connectors' 3 - the extra CPU/memory covers a full baseline replay.
      command = ["node", "dist/migrate.js", "--command", "pre-deploy", "--execute"]

      environment = local.d2_front_common_env
      secrets     = local.d2_front_common_secrets

      logConfiguration = {
        logDriver = "awslogs"
        options = {
          awslogs-group         = aws_cloudwatch_log_group.d2["front-workers"].name
          awslogs-region        = var.region
          awslogs-stream-prefix = "migrate"
        }
      }
    },
  ])

  tags = merge(local.common_tags, {
    Name  = "${local.name_prefix}-front-migrate"
    Phase = "D"
  })
}
