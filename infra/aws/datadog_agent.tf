# ---------------------------------------------------------------------------
# DBM monitoring service (spec #283, ticket T6) — the dedicated datadog-agent
# ECS Fargate family running the dust/datadog-agent image (the T5 thin build
# with the baked DBM check configs).
#
# Deliberately STANDALONE (not woven into the ecs_app.tf d2_services
# machinery): monitoring config churn must never re-register app task defs,
# and app deploys must never disturb monitoring (the spec's dedicated-service
# decision). The execution role DOES ride the shared d2_execution map
# (ecs_app.tf) — same PullOwnImages/WriteOwnLogs/ReadOwnSecret contract as
# every family.
#
# Network: the task's SG is granted 5432 ingress on BOTH database SGs
# (rds.tf's app-DB SG + temporal.tf's temporal-DB SG) — exactly one rule
# each, no other widening. Egress: all (the agent talks to the DBs, the DD
# intake over NAT, and pulls its image via the ECR endpoints).
#
# IAM: the TASK role is least-privilege — read the one datadog-db secret,
# rds:Describe* for instance discovery, cloudwatch metric reads for the
# check configs' aws: correlation block. Nothing else.
# ---------------------------------------------------------------------------

resource "aws_cloudwatch_log_group" "datadog_agent" {
  name              = "/aws/ecs/${local.name_prefix}-datadog-agent"
  retention_in_days = 30

  tags = merge(local.common_tags, {
    Name  = "/aws/ecs/${local.name_prefix}-datadog-agent"
    Phase = "D"
  })
}

resource "aws_security_group" "datadog_agent" {
  name        = "${local.name_prefix}-datadog-agent-task"
  description = "SG for the ${local.name_prefix} DBM datadog-agent task: outbound 5432 to the DBs + DD intake egress."
  vpc_id      = aws_vpc.main.id

  egress {
    description = "All egress (DB 5432, Datadog intake, ECR/image pulls via endpoints)"
    from_port   = 0
    to_port     = 0
    protocol    = "-1"
    cidr_blocks = ["0.0.0.0/0"]
  }

  tags = merge(local.common_tags, {
    Name  = "${local.name_prefix}-datadog-agent-task"
    Phase = "D"
  })
}

# Task role — the agent process itself. Read-only RDS/CloudWatch for the
# check configs' aws: correlation block + the one secret it injects.
resource "aws_iam_role" "datadog_agent_task" {
  name               = "${local.name_prefix}-datadog-agent-task"
  assume_role_policy = data.aws_iam_policy_document.ecs_tasks_assume.json

  tags = merge(local.common_tags, {
    Name  = "${local.name_prefix}-datadog-agent-task"
    Phase = "D"
  })
}

resource "aws_iam_role_policy" "datadog_agent_task" {
  name = "${local.name_prefix}-datadog-agent-task"
  role = aws_iam_role.datadog_agent_task.id

  policy = jsonencode({
    Version = "2012-10-17"
    Statement = [
      {
        Sid    = "ReadDatadogDbSecret"
        Effect = "Allow"
        Action = ["secretsmanager:GetSecretValue"]
        Resource = [
          aws_secretsmanager_secret.d2["datadog-db"].arn,
          "${aws_secretsmanager_secret.d2["datadog-db"].arn}:*",
        ]
      },
      {
        # Read-only instance discovery for the aws: correlation block.
        Sid    = "RdsDescribe"
        Effect = "Allow"
        # ListTagsForResource: Datadog's process checks join instance tags
        # (dbinstanceidentifier etc.) beyond the bare Describe shape.
        Action   = ["rds:DescribeDBInstances", "rds:DescribeDBClusters", "rds:ListTagsForResource"]
        Resource = "*"
      },
      {
        # CloudWatch metric reads (RDS/instance metrics) - read-only.
        Sid      = "CloudwatchRead"
        Effect   = "Allow"
        Action   = ["cloudwatch:ListMetrics", "cloudwatch:GetMetricData", "cloudwatch:GetMetricStatistics"]
        Resource = "*"
      },
    ]
  })
}

resource "aws_ecs_task_definition" "datadog_agent" {
  family                   = "${local.name_prefix}-datadog-agent"
  requires_compatibilities = ["FARGATE"]
  network_mode             = "awsvpc"
  # 7 postgres check instances polling a handful of stats views - the agent
  # idles far below this bracket; revisit on family growth.
  cpu                = 256
  memory             = 512
  execution_role_arn = aws_iam_role.d2_execution["datadog-agent"].arn
  task_role_arn      = aws_iam_role.datadog_agent_task.arn

  runtime_platform {
    operating_system_family = "LINUX"
    cpu_architecture        = "X86_64"
  }

  container_definitions = jsonencode([
    {
      name      = "datadog-agent"
      image     = "${local.ecr_registry}/dust/datadog-agent:latest"
      essential = true

      # No inbound listeners: the agent only dials out (DBs + DD intake).
      # Explicit empties per the #128 normalization (matches tika).
      portMappings   = []
      mountPoints    = []
      systemControls = []
      volumesFrom    = []

      environment = [
        { name = "ECS_FARGATE", value = "true" },
        { name = "DD_SITE", value = "datadoghq.com" },
      ]

      # The DBM passwords ride the T4 secret -> container env, where the
      # baked secret backend (read_secret.sh) resolves the conf.yaml's
      # ENC[<handle>] references. Never plaintext in this definition.
      secrets = [
        { name = "DATADOG_DB_APP_PASSWORD", valueFrom = "${aws_secretsmanager_secret.d2["datadog-db"].arn}:DATADOG_DB_APP_PASSWORD::" },
        { name = "DATADOG_DB_TEMPORAL_PASSWORD", valueFrom = "${aws_secretsmanager_secret.d2["datadog-db"].arn}:DATADOG_DB_TEMPORAL_PASSWORD::" },
        # The agent process's own credential - without it nothing ships to
        # the DD intake (same shared key every family's sidecar reads).
        { name = "DD_API_KEY", valueFrom = "${aws_secretsmanager_secret.d2["datadog"].arn}:DD_API_KEY::" },
      ]

      # Trivial liveness (pid 1 alive) - check failures surface in the
      # agent's own log stream and on the Datadog side.
      healthCheck = {
        command     = ["CMD-SHELL", "kill -0 1"]
        interval    = 30
        timeout     = 5
        retries     = 3
        startPeriod = 60
      }

      logConfiguration = {
        logDriver = "awslogs"
        options = {
          awslogs-group         = aws_cloudwatch_log_group.datadog_agent.name
          awslogs-region        = var.region
          awslogs-stream-prefix = "datadog-agent"
        }
      }
    },
  ])

  tags = merge(local.common_tags, {
    Name  = "${local.name_prefix}-datadog-agent"
    Phase = "D"
  })
}

resource "aws_ecs_service" "datadog_agent" {
  name            = "${local.name_prefix}-datadog-agent"
  cluster         = aws_ecs_cluster.main.id
  task_definition = aws_ecs_task_definition.datadog_agent.arn
  launch_type     = "FARGATE"
  desired_count   = 1

  # House pattern (every sibling service): the first task launch needs the
  # execution-role policy (image pull + secret read) already in place.
  depends_on = [aws_iam_role_policy.d2_execution["datadog-agent"]]

  network_configuration {
    subnets          = aws_subnet.private[*].id
    security_groups  = [aws_security_group.datadog_agent.id]
    assign_public_ip = false
  }

  # No LB, no service discovery: nothing calls the monitoring task.
}
