# ---------------------------------------------------------------------------
# Phase C5 - Self-hosted Temporal (issue #11): temporalio/auto-setup on ECS,
# with its OWN RDS (a single `temporal` database - RDS creates it at provision
# via db_name; there is NO SQL visibility DB, OpenSearch carries visibility)
# and its OWN OpenSearch domain (advanced-visibility store). Pattern-deps on
# C1 (rds.tf) and C3 (opensearch.tf); NOT shared resources with either.
#
# DECISIONS (operator-approved 2026-08-18, D1-D4):
#   D1 - This file creates the ECS CLUSTER (`${local.name_prefix}-ecs`); D2
#        reuses it for the app task definitions (its doc line is amended).
#   D2 - Temporal RDS: db.t4g.small Multi-AZ + 7d backups (PITR).
#   D3 - Temporal OpenSearch: t3.small.search x2 zone-aware 2 AZ, no dedicated
#        masters - same accepted AZ-loss outage posture as the app domain
#        (issue #9 sizing amendment applies in spirit).
#   D4 - PLAINTEXT IN THE VPC: self-hosted Temporal serves plaintext on 7233;
#        app clients opt in explicitly via TEMPORAL_MTLS=off (front +
#        connectors getConnectionOptions; env-check warns at boot). The GO
#        gate's "TLS everywhere" is scoped to internet-facing endpoints; this
#        is the documented exception.
#
# D4-ADJACENT POSTURE (called out so nobody "fixes" it by accident):
#   - The Temporal OpenSearch domain runs WITHOUT fine-grained access control:
#     auto-setup's ES client does not authenticate, so FGAC would break it.
#     Isolation = VPC-only subnets + SG (443 from the temporal task SG only)
#     + the broad es:ESHttp* resource policy below. Same accepted family as
#     the plaintext-7233 decision; harden post-cutover alongside server mTLS.
#   - The Temporal RDS parameter group pins rds.force_ssl=0: auto-setup's
#     postgres client does not negotiate TLS by default. Isolation = SG
#     (5432 from the temporal task SG only) + VPC-private subnets + CMK at
#     rest. Post-cutover hardening item (with server mTLS): enable PG TLS.
#
# SECRET POSTURE (simpler than C2/C3/C4): the RDS master password is
# RDS-MANAGED (manage_master_user_password) - never in TF state, no TF_VAR.
# ECS injects it from the RDS-managed secret (":password::" field extract)
# via the execution role grant below. D7 later migrates nothing here - this
# secret is already a Secrets Manager object created in C5, per the round-2
# self-contained decision.
#
# ROTATION (PR #75 review): RDS rotates the managed secret every 7 days
# (default; not changeable via Terraform), but ECS resolves `secrets` only
# at container start. Section (7) closes the gap: EventBridge rule on the
# secret's native "Secret Label Updated" (AWSCURRENT) event -> Lambda ->
# ECS UpdateService force_new_deployment. See README "Password rotation &
# recovery".
# ---------------------------------------------------------------------------

# (1) Security groups. The task SG is the hub: 7233 ingress from the VPC (D2
# tightens to the app task SGs), all egress (image pull via NAT + DNS + DB/ES).
# The DB and OpenSearch SGs accept traffic from the TASK SG only - tighter
# than the C1/C3 vpc_cidr posture because C5 owns both ends.
resource "aws_security_group" "temporal_task" {
  name        = "${local.name_prefix}-temporal-task"
  description = "Inbound Temporal frontend (7233) from the VPC for the ${local.name_prefix} self-hosted Temporal task."
  vpc_id      = aws_vpc.main.id

  ingress {
    description     = "Temporal gRPC frontend from the D2 app tasks (tightened from vpc_cidr in Phase D2)"
    from_port       = 7233
    to_port         = 7233
    protocol        = "tcp"
    security_groups = [aws_security_group.d2_app_task.id]
  }

  # D7 (#155): the temporal readiness canary Lambda probes the HTTP API
  # (grpc-gateway) on the frontend rpc httpPort - 7243 under the docker
  # default config - because DescribeNamespace there is an UNCACHED SQL
  # read (the only surface that fails in the DB-dead-while-RUNNING class).
  # Port reads the D7 single-source local (alarms.tf) so probe endpoint and
  # firewall rule cannot drift. In-place rule ADD only: no task-def change,
  # no roll, no D4 gate.
  ingress {
    description     = "Temporal HTTP API (7243) from the D7 canary Lambda SG"
    from_port       = local.temporal_http_api_port
    to_port         = local.temporal_http_api_port
    protocol        = "tcp"
    security_groups = [aws_security_group.temporal_canary.id]
  }

  egress {
    description = "All egress (Docker Hub pull via NAT, DNS, Postgres, OpenSearch)"
    from_port   = 0
    to_port     = 0
    protocol    = "-1"
    cidr_blocks = ["0.0.0.0/0"]
  }

  tags = merge(local.common_tags, {
    Name  = "${local.name_prefix}-temporal-task"
    Phase = "C"
  })
}

resource "aws_security_group" "temporal_db" {
  name        = "${local.name_prefix}-temporal-db"
  description = "Inbound Postgres (5432) from the ${local.name_prefix} Temporal task SG only."
  vpc_id      = aws_vpc.main.id

  ingress {
    description     = "Postgres from the Temporal task"
    from_port       = 5432
    to_port         = 5432
    protocol        = "tcp"
    security_groups = [aws_security_group.temporal_task.id]
  }

  # DBM (spec #283): the dedicated datadog-agent monitoring task - 5432 only,
  # no other widening.
  ingress {
    description     = "Postgres from the DBM datadog-agent task SG"
    from_port       = 5432
    to_port         = 5432
    protocol        = "tcp"
    security_groups = [aws_security_group.datadog_agent.id]
  }

  egress {
    description = "All egress (DB does not initiate)"
    from_port   = 0
    to_port     = 0
    protocol    = "-1"
    cidr_blocks = ["0.0.0.0/0"]
  }

  tags = merge(local.common_tags, {
    Name  = "${local.name_prefix}-temporal-db"
    Phase = "C"
  })
}

resource "aws_security_group" "temporal_opensearch" {
  name        = "${local.name_prefix}-temporal-vis"
  description = "Inbound HTTPS (443) from the ${local.name_prefix} Temporal task SG only."
  vpc_id      = aws_vpc.main.id

  ingress {
    description     = "OpenSearch from the Temporal task"
    from_port       = 443
    to_port         = 443
    protocol        = "tcp"
    security_groups = [aws_security_group.temporal_task.id]
  }

  egress {
    description = "All egress (domain does not initiate)"
    from_port   = 0
    to_port     = 0
    protocol    = "-1"
    cidr_blocks = ["0.0.0.0/0"]
  }

  tags = merge(local.common_tags, {
    Name  = "${local.name_prefix}-temporal-vis"
    Phase = "C"
  })
}

# (2) The stateful substrate - RDS. Mirrors rds.tf (C1) minus the app-specific
# parts: no replica (Temporal's DB is modest and Multi-AZ covers availability),
# force_ssl pinned 0 (see the D4-ADJACENT note up top). RDS itself creates the
# `temporal` database at provision (db_name below): auto-setup's script SKIPS
# createdb when DBNAME == POSTGRES_USER (temporal == temporal), so the
# database must already exist before the task boots - schema setup is all
# auto-setup does on the SQL side. The SQL visibility DB is never created nor
# needed: ENABLE_ES=true makes OpenSearch the visibility store (auto-setup
# skips SQL visibility setup entirely when ES is enabled). The RDS master user
# retains CREATEDB, but nothing in C5 depends on it.
resource "aws_db_subnet_group" "temporal" {
  name        = "${local.name_prefix}-temporal-db-subnet-group"
  description = "Private subnets for the ${local.name_prefix} Temporal RDS instance (Phase C5)."
  subnet_ids  = aws_subnet.private[*].id

  tags = merge(local.common_tags, {
    Name  = "${local.name_prefix}-temporal-db-subnet-group"
    Phase = "C"
  })
}

resource "aws_db_parameter_group" "temporal" {
  name_prefix = "${local.name_prefix}-temporal-pg-"
  family      = "postgres${var.temporal_db_engine_major}"

  # PLAINTEXT BY DESIGN (see file header): auto-setup's postgres client does
  # not negotiate TLS; encryption at rest (CMK) + SG isolation carry the
  # posture. Flipping this to 1 belongs with the post-cutover Temporal server
  # mTLS hardening item - NOT a one-line drive-by.
  parameter {
    name         = "rds.force_ssl"
    value        = "0"
    apply_method = "pending-reboot"
  }

  # DBM (spec #283): same six parameters as the app parameter group. The
  # force_ssl posture above is UNCHANGED — RDS still serves TLS optionally
  # (force_ssl=0 only means "not mandated"), so the monitoring agent connects
  # with ssl: require without touching that decision. The three postmaster-
  # level GUCs are pending-reboot and land at the T2 maintenance-window
  # reboot; the dynamic three apply on association.
  parameter {
    name         = "shared_preload_libraries"
    value        = "pg_stat_statements"
    apply_method = "pending-reboot"
  }
  parameter {
    name         = "track_activity_query_size"
    value        = "4096"
    apply_method = "pending-reboot"
  }
  parameter {
    name         = "pg_stat_statements.max"
    value        = "10000"
    apply_method = "pending-reboot"
  }
  parameter {
    name  = "pg_stat_statements.track"
    value = "ALL"
  }
  parameter {
    name  = "pg_stat_statements.track_utility"
    value = "off"
  }
  parameter {
    name  = "track_io_timing"
    value = "on"
  }

  lifecycle {
    create_before_destroy = true
  }

  tags = merge(local.common_tags, {
    Name  = "${local.name_prefix}-temporal-pg"
    Phase = "C"
  })
}

resource "aws_db_instance" "temporal" {
  identifier = "${local.name_prefix}-temporal-db"

  engine         = "postgres"
  engine_version = var.temporal_db_engine_version
  instance_class = var.temporal_db_instance_class

  storage_type      = "gp3"
  allocated_storage = var.temporal_db_allocated_storage_gb

  multi_az          = var.temporal_db_multi_az
  availability_zone = var.temporal_db_multi_az ? null : local.az_names[0]

  # RDS-managed master secret (never in TF state; ECS reads it via the
  # execution role + ":password::" field extract - see the task definition).
  username                    = "temporal"
  manage_master_user_password = true

  # ROTATION CADENCE NOTE (#308, Oct 2026): the 7-day default rotation
  # force-redeploys temporal through the EventBridge -> Lambda machinery
  # below (52 unforced deploy-churn cycles/year). Neither provider v6.58's
  # aws_db_instance nor the RDS API exposes the interval — the knob is on
  # the SECRET (Secrets Manager RotationRules), set out-of-band:
  #   aws secretsmanager rotate-secret --secret-id <rds-managed-arn> \
  #     --rotation-rules AutomaticallyAfterDays=30
  # (verified live 2026-10-09: rules now 30d, no immediate rotation fired,
  # temporal stayed 1/1 RUNNING). The EventBridge -> Lambda redeploy
  # machinery needs no change — it fires per rotation event, now ~12/yr.
  # Re-apply the command if the instance is ever recreated (new secret).

  # BOOTSTRAP-CRITICAL (PR #75 review): auto-setup skips createdb when
  # DBNAME == POSTGRES_USER (temporal == temporal), and a fresh RDS instance
  # ships only the `postgres` database - without this, schema setup hits a
  # nonexistent `temporal` database and the task crash-loops. RDS creates it
  # here at provision instead.
  db_name = "temporal"

  storage_encrypted = true
  kms_key_id        = aws_kms_key.foundation.arn

  db_subnet_group_name = aws_db_subnet_group.temporal.name
  parameter_group_name = aws_db_parameter_group.temporal.name

  # Subnet-group + SG: VPC-only.
  vpc_security_group_ids = [aws_security_group.temporal_db.id]
  publicly_accessible    = false

  backup_retention_period = var.temporal_db_backup_retention_days
  deletion_protection     = var.temporal_db_deletion_protection

  skip_final_snapshot       = var.temporal_db_skip_final_snapshot
  final_snapshot_identifier = var.temporal_db_skip_final_snapshot ? null : "${local.name_prefix}-temporal-db-final"

  # prevent_destroy must be a literal bool (Terraform forbids a variable
  # here). The Temporal DB holds workflow/event history - NOT reproducible
  # from any other store (unlike OpenSearch visibility, below). To destroy
  # for a greenfield teardown: flip this to false IN CODE (the break-glass)
  # AND set temporal_db_deletion_protection=false + temporal_db_skip_final_snapshot=true
  # in tfvars - see README "Teardown".
  lifecycle {
    prevent_destroy = true
  }

  tags = merge(local.common_tags, {
    Name  = "${local.name_prefix}-temporal-db"
    Phase = "C"
  })
}

# (3) The stateful substrate - OpenSearch (advanced visibility). Mirrors
# opensearch.tf (C3) minus FGAC (auto-setup's ES client cannot authenticate -
# see the D4-ADJACENT note). NO prevent_destroy here, deliberately: the
# visibility index is derived data (re-creatable via Temporal's reindex tool;
# worst case re-register the 3 search attributes), unlike the app domain's
# append-only analytics.
resource "aws_opensearch_domain" "temporal" {
  # OpenSearch caps domain_name at 28 chars (a-z, 0-9, hyphen):
  # prossima-prod-temporal-vis = 26. "-vis" = the visibility store.
  domain_name    = "${local.name_prefix}-temporal-vis"
  engine_version = var.temporal_opensearch_engine_version

  # Same accepted-outage posture as the app domain (issue #9 sizing
  # amendment): 2 data nodes / 2 AZ / no dedicated masters loses quorum on an
  # AZ loss - outage until node replacement. Visibility being briefly down
  # degrades listing/search in the UI; running workflows continue.
  cluster_config {
    instance_type          = var.temporal_opensearch_instance_type
    instance_count         = var.temporal_opensearch_instance_count
    zone_awareness_enabled = true

    zone_awareness_config {
      availability_zone_count = 2
    }
  }

  ebs_options {
    ebs_enabled = true
    volume_size = var.temporal_opensearch_ebs_size_gb
    volume_type = "gp3"
  }

  # At rest via the foundation CMK; in-flight the domain endpoint is HTTPS
  # (enforced below) - auto-setup talks ES over https on 443.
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

  vpc_options {
    subnet_ids = [aws_subnet.private[0].id, aws_subnet.private[1].id]

    # PR #75 review: without security_group_ids AWS attaches the VPC DEFAULT
    # security group to the domain ENIs - the 443-from-task-SG ingress rule
    # above would never be enforced and ES_SEEDS could not reach the domain.
    # Mirrors the C3 app-domain pattern (opensearch.tf).
    security_group_ids = [aws_security_group.temporal_opensearch.id]
  }

  # No FGAC (file header): the SG is the auth boundary - 443 from the Temporal
  # task SG only. The broad es:ESHttp* policy exists because an unauthenticated
  # ES client cannot pass an IAM-signed request either; VPC + SG carry it.
  access_policies = jsonencode({
    Version = "2012-10-17"
    Statement = [
      {
        Effect    = "Allow"
        Principal = { AWS = "*" }
        Action    = "es:ESHttp*"
        Resource  = "arn:aws:es:${var.region}:${data.aws_caller_identity.current.account_id}:domain/${local.name_prefix}-temporal-vis/*"
      },
    ]
  })

  tags = merge(local.common_tags, {
    Name  = "${local.name_prefix}-temporal-vis"
    Phase = "C"
  })
}

# (4) Compute - the ECS CLUSTER (D1: created here, REUSED by D2's app task
# definitions; do not create a second cluster in D2).
resource "aws_ecs_cluster" "main" {
  name = "${local.name_prefix}-ecs"

  tags = merge(local.common_tags, {
    Name  = "${local.name_prefix}-ecs"
    Phase = "C"
  })
}

resource "aws_cloudwatch_log_group" "temporal" {
  name              = "/aws/ecs/${local.name_prefix}-temporal"
  retention_in_days = 30

  tags = merge(local.common_tags, {
    Name  = "${local.name_prefix}-temporal-logs"
    Phase = "C"
  })
}

# The FireLens log_router's OWN awslogs group. Created OUT-OF-BAND on
# 2026-08-20 (the AWS FireLens example's default name) during the Datadog
# incident; adopted into Terraform via the import below (review round 1:
# GEN1 - every other group is a managed aws_cloudwatch_log_group with
# retention; this one had NONE = unbounded growth, audit O4). 30d matches
# the C5 posture.
import {
  to = aws_cloudwatch_log_group.temporal_firelens
  id = "/ecs/ecs-aws-firelens-sidecar-container"
}

resource "aws_cloudwatch_log_group" "temporal_firelens" {
  name              = "/ecs/ecs-aws-firelens-sidecar-container"
  retention_in_days = 30

  tags = merge(local.common_tags, {
    Name  = "${local.name_prefix}-temporal-firelens-logs"
    Phase = "C"
  })
}

# Datadog API key for the temporal FireLens stack (log shipping + APM
# agent). ZERO versions in Terraform - the operator populates via
# scripts/populate_d2_secrets.sh (the temporal-datadog family), same
# posture as the D2 secret shells: no secret material in TF state text,
# and the leaked-plaintext era (revisions :3-:6) ends here.
resource "aws_secretsmanager_secret" "temporal_datadog" {
  name        = "${local.name_prefix}-secret-temporal-datadog"
  description = "Temporal Datadog API key (JSON, operator-populated via scripts/populate_d2_secrets.sh). Never versioned in Terraform."

  tags = merge(local.common_tags, {
    Name  = "${local.name_prefix}-secret-temporal-datadog"
    Phase = "C"
  })
}

# (5) Execution role: exactly what the task needs - write its logs, read the
# RDS-managed master secret. No ECR pull (public Docker Hub image via NAT).
# D2's app execution role is separate (it needs ECR + the full secret set).
data "aws_iam_policy_document" "ecs_tasks_assume" {
  statement {
    effect  = "Allow"
    actions = ["sts:AssumeRole"]

    principals {
      type        = "Service"
      identifiers = ["ecs-tasks.amazonaws.com"]
    }
  }
}

resource "aws_iam_role" "temporal_task_execution" {
  name               = "${local.name_prefix}-temporal-task-execution"
  assume_role_policy = data.aws_iam_policy_document.ecs_tasks_assume.json

  tags = merge(local.common_tags, {
    Name  = "${local.name_prefix}-temporal-task-execution"
    Phase = "C"
  })
}

resource "aws_iam_role_policy" "temporal_task_execution" {
  name = "${local.name_prefix}-temporal-task-execution"
  role = aws_iam_role.temporal_task_execution.id

  policy = jsonencode({
    Version = "2012-10-17"
    Statement = [
      {
        Sid    = "WriteOwnLogs"
        Effect = "Allow"
        Action = [
          "logs:CreateLogStream",
          "logs:PutLogEvents",
        ]
        Resource = "${aws_cloudwatch_log_group.temporal.arn}:*"
      },
      {
        Sid    = "ReadTemporalSecrets"
        Effect = "Allow"
        Action = ["secretsmanager:GetSecretValue"]
        Resource = [
          # The RDS-managed master secret (created by aws_db_instance.temporal)
          # and the FireLens/Datadog key. Scoped to exactly these - not
          # secretsmanager:* (D7 owns the rest).
          aws_db_instance.temporal.master_user_secret[0].secret_arn,
          aws_secretsmanager_secret.temporal_datadog.arn,
        ]
      },
      {
        # FireLens log_router's OWN awslogs output (the router is a container
        # too - its stdout ships via plain awslogs to
        # aws_cloudwatch_log_group.temporal_firelens). Terraform owns the
        # group, so CreateLogGroup is deliberately absent: the group always
        # exists at first boot (the 2026-08-20 out-of-band incident needed
        # it only because the group was unmanaged).
        Sid    = "WriteFirelensRouterLogs"
        Effect = "Allow"
        Action = [
          "logs:CreateLogStream",
          "logs:PutLogEvents",
        ]
        Resource = [
          aws_cloudwatch_log_group.temporal_firelens.arn,
          "${aws_cloudwatch_log_group.temporal_firelens.arn}:*",
        ]
      },
    ]
  })
}

# (6) Task definition - temporalio/auto-setup (exact-tag pinned, multi-arch;
# arm64 verified against Docker Hub 2026-08-18). All-in-one (frontend,
# history, matching, worker) - 1 vCPU / 2 GB to start. ONE task (desired=1):
# a Temporal task outage PAUSES workflows (workers retry) - accepted v1
# posture, same family as the D3 accepted-outage decision; scale to 2 when
# traffic warrants (auto-setup instances are horizontally scale-safe).
resource "aws_ecs_task_definition" "temporal" {
  family                   = "${local.name_prefix}-temporal"
  requires_compatibilities = ["FARGATE"]
  network_mode             = "awsvpc"
  cpu                      = 1024
  memory                   = 2048
  execution_role_arn       = aws_iam_role.temporal_task_execution.arn
  # No task role: the server needs no AWS API access beyond its execution role.
  task_role_arn = null

  runtime_platform {
    operating_system_family = "LINUX"
    cpu_architecture        = "ARM64"
  }

  container_definitions = jsonencode([
    {
      name      = "temporal"
      image     = var.temporal_image
      essential = true

      portMappings = [
        {
          containerPort = 7233
          # hostPort is what the API echoes back for awsvpc tasks - include
          # it or the normalized state never matches config (#128).
          hostPort = 7233
          protocol = "tcp"
        },
      ]

      environment = [
        # SQL persistence. RDS pre-creates the `temporal` database (db_name);
        # auto-setup only applies the schema at boot (it skips createdb when
        # DBNAME == POSTGRES_USER). VISIBILITY_DBNAME is INERT while
        # ENABLE_ES=true - no SQL visibility database is created or used;
        # ES advanced visibility carries it (ES_VIS_TYPE=advanced below).
        { name = "DB", value = "postgres12" },
        { name = "DB_PORT", value = "5432" },
        { name = "POSTGRES_SEEDS", value = aws_db_instance.temporal.address },
        { name = "POSTGRES_USER", value = "temporal" },
        { name = "DBNAME", value = "temporal" },
        { name = "VISIBILITY_DBNAME", value = "temporal_visibility" },
        # Advanced visibility on the dedicated OpenSearch domain. ES_VERSION=v7
        # is deliberate against OpenSearch 2.x: OpenSearch speaks the ES 7.10
        # lineage and does NOT emit the ES8 product header that a v8 client
        # requires (a v8 client hard-rejects it). ES_SCHEME=https matches the
        # enforced-HTTPS domain endpoint.
        { name = "ENABLE_ES", value = "true" },
        { name = "ES_SEEDS", value = aws_opensearch_domain.temporal.endpoint },
        { name = "ES_PORT", value = "443" },
        { name = "ES_SCHEME", value = "https" },
        { name = "ES_VERSION", value = "v7" },
        { name = "ES_VIS_TYPE", value = "advanced" },
        # Unified Datadog service tagging (logs + traces correlation).
        # Values are public metadata; the KEY is the secret below.
        { name = "DD_ENV", value = "prod" },
        { name = "DD_SERVICE", value = "temporal" },
        { name = "DD_VERSION", value = "0.01" },
        { name = "DD_LOGS_INJECTION", value = "true" },
      ]

      # Explicit empty arrays: the ECS API RETURNS these normalized fields
      # on every register; omitting them in config is a perpetual
      # drift/replace loop (#128). Config == API shape = no noise.
      mountPoints    = []
      systemControls = []
      volumesFrom    = []

      secrets = [
        {
          # Field-extract from the RDS-MANAGED secret (never in TF state):
          # the ARN's ":password::" suffix selects the JSON key.
          name      = "POSTGRES_PWD"
          valueFrom = "${aws_db_instance.temporal.master_user_secret[0].secret_arn}:password::"
        },
      ]

      # FireLens: the app container's stdout/stderr ships to Datadog via
      # the log_router below (awsfirelens). ${DD_API_KEY} is resolved by
      # fluent-bit from the ROUTER's environment (its ECS secrets block) -
      # the key never appears in task-def text (the 2026-08-20 revisions
      # :3-:6 embedded it in PLAINTEXT here; audit L3/W0-2).
      logConfiguration = {
        logDriver = "awsfirelens"
        options = {
          Name     = "datadog"
          Host     = "http-intake.logs.datadoghq.com"
          TLS      = "on"
          provider = "ecs"
          apikey   = "$${DD_API_KEY}"
        }
      }
    },

    # Datadog agent (APM traces; the temporal server emits via the DD_*
    # envs above). Key via the same Secrets Manager secret - env from ECS
    # secrets, never plaintext.
    {
      name      = "datadog-agent"
      image     = "public.ecr.aws/datadog/agent:latest"
      essential = true

      environment = [
        { name = "ECS_FARGATE", value = "true" },
        { name = "DD_APM_ENABLED", value = "true" },
        { name = "DD_SITE", value = "datadoghq.com" },
      ]

      # Explicit empties - see the temporal container's note (#128).
      portMappings   = []
      mountPoints    = []
      systemControls = []
      volumesFrom    = []

      secrets = [
        {
          name      = "DD_API_KEY"
          valueFrom = "${aws_secretsmanager_secret.temporal_datadog.arn}:DD_API_KEY::"
        },
      ]
    },

    # FireLens log_router: fluent-bit, configured purely by the FireLens
    # integration (no custom config file). Its OWN output goes to the
    # MANAGED firelens group via plain awslogs (non-blocking with a 25MB
    # buffer, matching the live shape); no awslogs-create-group - the
    # group is Terraform-guaranteed.
    {
      name      = "log_router"
      image     = "public.ecr.aws/aws-observability/aws-for-fluent-bit:stable"
      essential = true

      # Runs as root - the live (converged-from-out-of-band) shape; captured
      # so config matches state (#128).
      user = "0"

      firelensConfiguration = {
        type = "fluentbit"
      }

      # Explicit empties - see the temporal container's note (#128).
      environment    = []
      portMappings   = []
      mountPoints    = []
      systemControls = []
      volumesFrom    = []

      # Resolves the ${DD_API_KEY} placeholders in the temporal container's
      # awsfirelens options above (FireLens secret substitution reads the
      # ROUTER's env).
      secrets = [
        {
          name      = "DD_API_KEY"
          valueFrom = "${aws_secretsmanager_secret.temporal_datadog.arn}:DD_API_KEY::"
        },
      ]

      logConfiguration = {
        logDriver = "awslogs"
        options = {
          awslogs-group         = aws_cloudwatch_log_group.temporal_firelens.name
          awslogs-region        = var.region
          awslogs-stream-prefix = "firelens"
          mode                  = "non-blocking"
          max-buffer-size       = "25m"
        }
      }
    },
  ])

  tags = merge(local.common_tags, {
    Name  = "${local.name_prefix}-temporal"
    Phase = "C"
  })
}

# (6b) One-off BOOTSTRAP task (run manually once after apply, then never):
# auto-setup's curl ALWAYS sends -u ":" (empty basic auth); the OpenSearch
# access-policy front rejects ANY Authorization header that is not SigV4
# (403 - verified live 2026-08-19), so its ES wait loops forever. This task
# strips the --user args from the bootstrap script (anonymous requests pass
# the Allow-* policy), runs the FULL setup (SQL schemas, ES visibility
# index/template, default namespace, search attributes), and exits. The
# long-running service runs the plain temporalio/server image instead.
resource "aws_ecs_task_definition" "temporal_bootstrap" {
  family                   = "${local.name_prefix}-temporal-bootstrap"
  requires_compatibilities = ["FARGATE"]
  network_mode             = "awsvpc"
  cpu                      = 1024
  memory                   = 2048
  execution_role_arn       = aws_iam_role.temporal_task_execution.arn

  runtime_platform {
    operating_system_family = "LINUX"
    cpu_architecture        = "ARM64"
  }

  container_definitions = jsonencode([
    {
      name      = "temporal-bootstrap"
      image     = var.temporal_bootstrap_image
      essential = true

      entrypoint = ["bash"]
      command = [
        "-c",
        # Strip the empty --user args auto-setup hardcodes (the 403 trap),
        # then run the unmodified bootstrap.
        "cp /etc/temporal/auto-setup.sh /tmp/s.sh && sed -i 's| --user \"$${ES_USER}\":\"$${ES_PWD}\"||g' /tmp/s.sh && exec bash /tmp/s.sh",
      ]

      environment = [
        { name = "DB", value = "postgres12" },
        { name = "DB_PORT", value = "5432" },
        { name = "POSTGRES_SEEDS", value = aws_db_instance.temporal.address },
        { name = "POSTGRES_USER", value = "temporal" },
        { name = "DBNAME", value = "temporal" },
        { name = "VISIBILITY_DBNAME", value = "temporal_visibility" },
        { name = "ENABLE_ES", value = "true" },
        { name = "ES_SEEDS", value = aws_opensearch_domain.temporal.endpoint },
        { name = "ES_PORT", value = "443" },
        { name = "ES_SCHEME", value = "https" },
        { name = "ES_VERSION", value = "v7" },
        { name = "ES_VIS_TYPE", value = "advanced" },
      ]

      secrets = [
        {
          name      = "POSTGRES_PWD"
          valueFrom = "${aws_db_instance.temporal.master_user_secret[0].secret_arn}:password::"
        },
      ]

      logConfiguration = {
        logDriver = "awslogs"
        options = {
          awslogs-group         = aws_cloudwatch_log_group.temporal.name
          awslogs-region        = var.region
          awslogs-stream-prefix = "bootstrap"
        }
      }
    },
  ])

  tags = merge(local.common_tags, {
    Name  = "${local.name_prefix}-temporal-bootstrap"
    Phase = "C"
  })
}

resource "aws_ecs_service" "temporal" {
  name            = "${local.name_prefix}-temporal"
  cluster         = aws_ecs_cluster.main.id
  task_definition = aws_ecs_task_definition.temporal.arn
  desired_count   = 1

  # Fargate in the private subnets; the image pulls from Docker Hub via the
  # NAT gateway (enable_nat_gateway=true in tfvars).
  launch_type = "FARGATE"

  network_configuration {
    subnets          = [aws_subnet.private[0].id]
    security_groups  = [aws_security_group.temporal_task.id]
    assign_public_ip = false
  }

  # Deliberately NO load balancer: nothing public fronts Temporal (D4). The
  # "endpoint" is the task ENI's private IP (README C5 - fetch via
  # describe-tasks). D5 adds Cloud Map DNS for stable names.

  # The task fetches its secret via the execution role at container start;
  # ordering the service after the role POLICY kills the classic first-boot
  # race where the task starts before the grant propagates and fails to
  # fetch POSTGRES_PWD ("unable to assume the execution role" crash-loop
  # until ECS retries land after propagation).
  depends_on = [aws_iam_role_policy.temporal_task_execution]


  # #111: Cloud Map registration - the DNS name temporal.prossima.internal
  # resolves to this task's ENI and follows it across redeploys/rotations
  # (consumers dial local.temporal_address_dns in ecs_app.tf).
  service_registries {
    registry_arn = aws_service_discovery_service.d2["temporal"].arn
  }

  tags = merge(local.common_tags, {
    Name  = "${local.name_prefix}-temporal"
    Phase = "C"
  })
}

# (7) Rotation-triggered redeploy (PR #75 review, P1): keep the running task
# in step with the 7-day RDS-managed password rotation. EventBridge matches
# the secret's NATIVE "Secret Label Updated" event (source aws.secretsmanager
# - enabled by default for every secret, default bus). The pattern is scoped
# THREE ways: detail-type, labelUpdated=AWSCURRENT (the label Secrets Manager
# moves when the active value changes - covers rotation AND manual updates),
# and resources=[the temporal secret ARN] - the C1 app-DB RDS-managed secret
# rotates on the same cadence and must NOT redeploy Temporal. The Lambda
# re-checks the ARN (belt-and-braces) and forces a new deployment, which
# starts a replacement container that re-resolves POSTGRES_PWD at boot.
resource "aws_cloudwatch_log_group" "temporal_rotation_redeploy" {
  name              = "/aws/lambda/${local.name_prefix}-temporal-rotation-redeploy"
  retention_in_days = 30

  tags = merge(local.common_tags, {
    Name  = "${local.name_prefix}-temporal-rotation-redeploy-logs"
    Phase = "C"
  })
}

data "aws_iam_policy_document" "lambda_assume" {
  statement {
    effect  = "Allow"
    actions = ["sts:AssumeRole"]

    principals {
      type        = "Service"
      identifiers = ["lambda.amazonaws.com"]
    }
  }
}

resource "aws_iam_role" "temporal_rotation_redeploy" {
  name               = "${local.name_prefix}-temporal-rotation-redeploy"
  assume_role_policy = data.aws_iam_policy_document.lambda_assume.json

  tags = merge(local.common_tags, {
    Name  = "${local.name_prefix}-temporal-rotation-redeploy"
    Phase = "C"
  })
}

resource "aws_iam_role_policy" "temporal_rotation_redeploy" {
  name = "${local.name_prefix}-temporal-rotation-redeploy"
  role = aws_iam_role.temporal_rotation_redeploy.id

  policy = jsonencode({
    Version = "2012-10-17"
    Statement = [
      {
        # CreateLogGroup on the EXACT group ARN only (not a wildcard): if
        # the group is ever absent at invoke time the function self-heals
        # instead of failing silently — the 2026-09-01 incident was
        # invisible because the deployed group was missing and this action
        # was absent.
        Sid    = "WriteOwnLogs"
        Effect = "Allow"
        Action = [
          "logs:CreateLogGroup",
          "logs:CreateLogStream",
          "logs:PutLogEvents",
        ]
        Resource = [
          aws_cloudwatch_log_group.temporal_rotation_redeploy.arn,
          "${aws_cloudwatch_log_group.temporal_rotation_redeploy.arn}:*",
        ]
      },
      {
        # Exactly one permission on exactly one resource: force a new
        # deployment of the Temporal service. No ecs:*, no cluster-wide grant.
        Sid      = "ForceTemporalRedeploy"
        Effect   = "Allow"
        Action   = ["ecs:UpdateService"]
        Resource = aws_ecs_service.temporal.id
      },
    ]
  })
}

data "archive_file" "temporal_rotation_redeploy" {
  type        = "zip"
  source_file = "${path.module}/lambda/temporal_rotation_redeploy.py"
  # .terraform/ is gitignored; the zip is a build artifact, not source.
  output_path = "${path.module}/.terraform/tmp/temporal_rotation_redeploy.zip"
}

resource "aws_lambda_function" "temporal_rotation_redeploy" {
  function_name = "${local.name_prefix}-temporal-rotation-redeploy"
  role          = aws_iam_role.temporal_rotation_redeploy.arn

  runtime       = "python3.13"
  handler       = "temporal_rotation_redeploy.handler"
  architectures = ["arm64"]

  filename         = data.archive_file.temporal_rotation_redeploy.output_path
  source_code_hash = data.archive_file.temporal_rotation_redeploy.output_base64sha256

  timeout = 30

  environment {
    variables = {
      TEMPORAL_ECS_CLUSTER   = aws_ecs_cluster.main.name
      TEMPORAL_ECS_SERVICE   = aws_ecs_service.temporal.name
      TEMPORAL_DB_SECRET_ARN = aws_db_instance.temporal.master_user_secret[0].secret_arn
    }
  }

  tags = merge(local.common_tags, {
    Name  = "${local.name_prefix}-temporal-rotation-redeploy"
    Phase = "C"
  })
}

resource "aws_cloudwatch_event_rule" "temporal_db_rotation" {
  name        = "${local.name_prefix}-temporal-db-rotation"
  description = "Temporal RDS master-secret rotation (AWSCURRENT label move) triggers an ECS redeploy so the task re-resolves the password."

  event_pattern = jsonencode({
    source      = ["aws.secretsmanager"]
    detail-type = ["Secret Label Updated"]
    resources   = [aws_db_instance.temporal.master_user_secret[0].secret_arn]
    detail = {
      labelUpdated = ["AWSCURRENT"]
    }
  })

  tags = merge(local.common_tags, {
    Name  = "${local.name_prefix}-temporal-db-rotation"
    Phase = "C"
  })
}

resource "aws_cloudwatch_event_target" "temporal_db_rotation" {
  rule = aws_cloudwatch_event_rule.temporal_db_rotation.name
  arn  = aws_lambda_function.temporal_rotation_redeploy.arn
}

resource "aws_lambda_permission" "temporal_db_rotation" {
  statement_id  = "AllowEventBridgeTemporalDbRotation"
  action        = "lambda:InvokeFunction"
  function_name = aws_lambda_function.temporal_rotation_redeploy.function_name
  principal     = "events.amazonaws.com"
  source_arn    = aws_cloudwatch_event_rule.temporal_db_rotation.arn
}
