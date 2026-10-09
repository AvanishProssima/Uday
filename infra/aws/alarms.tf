# ---------------------------------------------------------------------------
# Phase D7 - Alarms & paging (issues #155 + #19, alarms half): the SNS
# backbone, the metric alarm set, the EventBridge essential-exit page, and
# the temporal readiness canary.
#
# WHY THIS FILE EXISTS (the 2026-09-01 outage, root cause chain on #17): the
# temporal RDS master password rotated, the rotation Lambda failed silently,
# the temporal task went DB-dead while staying ACTIVE/RUNNING 1/1, and
# front-workers OOM-crash-looped (exit 137, every ~4 min) - and NO existing
# surface said a word. Every monitoring claim below was false that day:
# "service ACTIVE" != "service can serve"; "container running" != "DB alive".
# This file makes each of those failure legs page the alerts topic.
#
# DESIGN FACTS the alarm choices are pinned to (all live-verified 2026-09-02,
# do not "fix" without re-verifying):
#   - AWS/ECS per-service metrics in this account are LiveTaskCount,
#     CPUUtilization, MemoryUtilization (containerInsights is DISABLED and
#     RunningTaskCount does NOT exist here - list-metrics verified empty).
#   - The front-api target group probes the SHALLOW /api/healthz/ready
#     (checks nothing by design, alb.tf D1 contract); the connectors target
#     group probes the substantive D3 /ready (a real DB round trip). So
#     connectors-TG unhealthiness is the app-DB-down signal; front-api-TG
#     unhealthiness means the process itself is down/draining.
#   - front-api 5xx baseline: 223 in 7 days with hourly bursts to 21 - the
#     known constant 500 on /api/app-status (STATUS_PAGE_API_TOKEN unset,
#     tracked separately). A near-zero 5xx threshold there would page daily
#     on that noise; 10 per 5 min sustained 15 min is >20x above the worst
#     observed hour and still far below a real "everything 500s" incident.
#   - front-workers MemoryUtilization hit 99.49% during the OOM incident
#     (normal avg-max ~55%) - the memory alarm at 85% would have fired first.
#
# SECRETS: none. The topic ARN, endpoints, and thresholds are config. The
# email endpoints ride tfvars (alerts_email_endpoints) - an ADDRESS is not a
# secret; subscription confirmation is the operator's click in the runbook.
# ---------------------------------------------------------------------------

# (1) The alerts SNS topic - the single destination every alarm and page in
# this file publishes to. The topic POLICY lives in section (3): two of the
# publishers are SERVICE principals with no IAM identity (CloudWatch alarms,
# EventBridge), and an explicit policy can only be complete once the
# EventBridge rule (its SourceArn) exists - colocating policy and rule
# keeps the dependency graph acyclic without string-literal ARNs.
resource "aws_sns_topic" "alerts" {
  name         = "${local.name_prefix}-alerts"
  display_name = "Prossima Prod Alerts"

  tags = merge(local.common_tags, {
    Name  = "${local.name_prefix}-alerts"
    Phase = "D"
  })
}

# One email subscription per operator address (tfvars). An empty list (the
# default, and the PR-time state) renders ZERO resources - the addresses are
# filled at apply time per the runbook. Email subscriptions stay PENDING
# until each recipient clicks the confirmation AWS sends; the runbook's
# apply-time verification asserts every subscription reaches CONFIRMED - an
# unconfirmed subscription silently swallows every page this file sends.
resource "aws_sns_topic_subscription" "alerts_email" {
  for_each = toset(var.alerts_email_endpoints)

  topic_arn = aws_sns_topic.alerts.arn
  protocol  = "email"
  endpoint  = each.value
}

# (2) The metric alarm set. Every alarm pages the topic on BOTH transitions
# (alarm and OK) - the OK email is how an on-call reader learns an incident
# ended without opening the console. Thresholds cite the measured baselines
# in the file header; they are literals on purpose (GEN2: each is a reviewed
# number with its evidence in the description, not a knob).
locals {
  alerts_actions = [aws_sns_topic.alerts.arn]

  # All eleven long-running ECS services, keyed by short name and valued by
  # the SERVICE RESOURCE (not a string) - the LiveTaskCount dimension reads
  # .name off the resource, so this map cannot drift from reality. temporal
  # lives in temporal.tf; egress-proxy (E6) joins with its own task def in
  # egress.tf; the other nine in ecs_app.tf.
  d7_ecs_services = {
    core               = aws_ecs_service.core
    oauth              = aws_ecs_service.oauth
    connectors         = aws_ecs_service.connectors
    connectors-workers = aws_ecs_service.connectors_workers
    tika               = aws_ecs_service.tika
    litellm            = aws_ecs_service.litellm
    web-session        = aws_ecs_service.web_session
    egress-proxy       = aws_ecs_service.egress_proxy
    front-api          = aws_ecs_service.front_api
    front-workers      = aws_ecs_service.front_workers
    temporal           = aws_ecs_service.temporal
  }
}

# 2a. "Service has zero running tasks" - the alarm the ACTIVE-but-empty
# failure mode lacked. LiveTaskCount (NOT RunningTaskCount: verified absent
# in this account, header fact 1). Missing data = BREACHING: a metric that
# stops existing is itself an incident signal (cluster/service deleted,
# telemetry path broken), and for a zero-page alarm failing closed is the
# only sane posture. 3 datapoints of 5 at 60s: a rolling deploy (min-healthy
# 100%, the service default) never dips below 1, so this only fires on a
# genuinely empty service.
resource "aws_cloudwatch_metric_alarm" "no_running_task" {
  for_each = local.d7_ecs_services

  alarm_name        = "${local.name_prefix}-${each.key}-no-running-task"
  alarm_description = "ECS service ${each.key} has ZERO running tasks (3 of 5 one-minute LiveTaskCount samples < 1; missing data counts as breaching). WHAT TO DO: aws ecs describe-services --cluster ${aws_ecs_cluster.main.name} --services ${each.value.name}; check the most recent stopped task's stoppedReason (aws ecs list-tasks returns nothing when empty - use the service events and the ${each.key} log group). If a deploy just rolled it, ./scripts/deploy_gate.sh wait ${each.key}."
  namespace         = "AWS/ECS"
  metric_name       = "LiveTaskCount"
  dimensions = {
    ClusterName = aws_ecs_cluster.main.name
    ServiceName = each.value.name
  }
  statistic           = "Average"
  period              = 60
  evaluation_periods  = 5
  datapoints_to_alarm = 3
  threshold           = 1
  comparison_operator = "LessThanThreshold"
  treat_missing_data  = "breaching"

  alarm_actions = local.alerts_actions
  ok_actions    = local.alerts_actions

  tags = merge(local.common_tags, {
    Name  = "${local.name_prefix}-${each.key}-no-running-task"
    Phase = "D"
  })
}

# 2b. Rotation-Lambda errors - the leg that failed SILENTLY for a week
# before the 2026-09-01 outage (the Lambda's Errors metric literally holds
# 4 errors / 5 invocations that day). One failed invocation pages within the
# hour window; the rotation only fires ~weekly, so any datapoint is news.
resource "aws_cloudwatch_metric_alarm" "rotation_lambda_errors" {
  alarm_name        = "${local.name_prefix}-rotation-lambda-errors"
  alarm_description = "The temporal password-rotation redeploy Lambda errored (>= 1 in the last hour). This is the protection that was silently dead before the 2026-09-01 outage: with it failing, the temporal task keeps a STALE DB password until its pool recycles, then every Temporal op fails. WHAT TO DO: aws logs filter-log-events --log-group-name ${aws_cloudwatch_log_group.temporal_rotation_redeploy.name} (the PR #151 fix added self-healing log perms, so the failure is now visible); README C5 'Password rotation & recovery' has the manual force-roll one-liner."
  namespace         = "AWS/Lambda"
  metric_name       = "Errors"
  dimensions = {
    FunctionName = aws_lambda_function.temporal_rotation_redeploy.function_name
  }
  statistic           = "Sum"
  period              = 3600
  evaluation_periods  = 1
  threshold           = 1
  comparison_operator = "GreaterThanOrEqualToThreshold"
  treat_missing_data  = "notBreaching"

  alarm_actions = local.alerts_actions
  ok_actions    = local.alerts_actions

  tags = merge(local.common_tags, {
    Name  = "${local.name_prefix}-rotation-lambda-errors"
    Phase = "D"
  })
}

# 2c. ALB target-group health. Two DIFFERENT meanings, deliberately separate
# resources (not a for_each): the front-api TG probes the SHALLOW
# /api/healthz/ready (checks nothing by design - drain/liveness), so its
# unhealthiness means the front-api PROCESS is down or shutting down; the
# connectors TG probes the substantive D3 /ready (a real DB round trip), so
# its unhealthiness means the app DB (or connectors itself) is failing -
# that is the app-DB-down page for the public surface. 3 of 5 one-minute
# samples ignores grace-period boot flaps and deploy re-registrations.
resource "aws_cloudwatch_metric_alarm" "tg_unhealthy_front_api" {
  alarm_name        = "${local.name_prefix}-front-api-tg-unhealthy"
  alarm_description = "front-api ALB target group reports unhealthy targets (3 of 5 one-minute samples >= 1). The TG probes /api/healthz/ready - SHALLOW by design (checks nothing but drain state) - so this firing means the front-api process is down, shutting down, or failing to register. WHAT TO DO: aws elbv2 describe-target-health --target-group-arn <front-api TG>; then the front-api log group and the service's stopped-task reasons. If the whole app is erroring instead, the DB-down signal is the connectors TG / the no-running-task alarms."
  namespace         = "AWS/ApplicationELB"
  metric_name       = "UnHealthyHostCount"
  dimensions = {
    TargetGroup  = aws_lb_target_group.front_api.arn_suffix
    LoadBalancer = aws_lb.app.arn_suffix
  }
  statistic           = "Maximum"
  period              = 60
  evaluation_periods  = 5
  datapoints_to_alarm = 3
  threshold           = 1
  comparison_operator = "GreaterThanOrEqualToThreshold"
  treat_missing_data  = "notBreaching"

  alarm_actions = local.alerts_actions
  ok_actions    = local.alerts_actions

  tags = merge(local.common_tags, {
    Name  = "${local.name_prefix}-front-api-tg-unhealthy"
    Phase = "D"
  })
}

resource "aws_cloudwatch_metric_alarm" "tg_unhealthy_connectors" {
  alarm_name        = "${local.name_prefix}-connectors-tg-unhealthy"
  alarm_description = "connectors ALB target group reports unhealthy targets (3 of 5 one-minute samples >= 1). The TG probes the SUBSTANTIVE D3 /ready (a real SELECT through the Sequelize pool), so this firing usually means the app Postgres is unreachable/failing auth - or connectors itself is. WHAT TO DO: curl a connectors task :3002/ready from in-VPC (the 503 body names the failed dependency); then the app DB (RDS console/events); the front-api 5xx and no-running-task alarms tell you how far it has spread."
  namespace         = "AWS/ApplicationELB"
  metric_name       = "UnHealthyHostCount"
  dimensions = {
    TargetGroup  = aws_lb_target_group.connectors.arn_suffix
    LoadBalancer = aws_lb.app.arn_suffix
  }
  statistic           = "Maximum"
  period              = 60
  evaluation_periods  = 5
  datapoints_to_alarm = 3
  threshold           = 1
  comparison_operator = "GreaterThanOrEqualToThreshold"
  treat_missing_data  = "notBreaching"

  alarm_actions = local.alerts_actions
  ok_actions    = local.alerts_actions

  tags = merge(local.common_tags, {
    Name  = "${local.name_prefix}-connectors-tg-unhealthy"
    Phase = "D"
  })
}

# E6 (#26): the egress NLB target group probes the SUBSTANTIVE /ready (the
# S3 credential-chain resolution under a 2s timeout - D3 #15), so
# unhealthiness means the proxy's task-role credential path (or the process
# itself) is broken and every policy lookup would fail closed. NOTE the
# namespace: this TG hangs off the NETWORK LB (AWS/NetworkELB), not the ALB.
resource "aws_cloudwatch_metric_alarm" "tg_unhealthy_egress_proxy" {
  alarm_name        = "${local.name_prefix}-egress-proxy-tg-unhealthy"
  alarm_description = "egress-proxy NLB target group reports unhealthy targets (3 of 5 one-minute samples >= 1). The TG probes the SUBSTANTIVE /ready (S3 credential resolution, 2s timeout), so this firing means the egress-proxy process is down or its task-role credential chain is broken - every sandbox egress policy lookup would fail closed. WHAT TO DO: aws elbv2 describe-target-health --target-group-arn <egress TG>; the egress-proxy log group; verify the task role policy still grants S3 read on the egress-policy bucket + kms:Decrypt on the foundation key."
  namespace         = "AWS/NetworkELB"
  metric_name       = "UnHealthyHostCount"
  dimensions = {
    TargetGroup  = aws_lb_target_group.egress_proxy.arn_suffix
    LoadBalancer = aws_lb.egress_nlb.arn_suffix
  }
  statistic           = "Maximum"
  period              = 60
  evaluation_periods  = 5
  datapoints_to_alarm = 3
  threshold           = 1
  comparison_operator = "GreaterThanOrEqualToThreshold"
  treat_missing_data  = "notBreaching"

  alarm_actions = local.alerts_actions
  ok_actions    = local.alerts_actions

  tags = merge(local.common_tags, {
    Name  = "${local.name_prefix}-egress-proxy-tg-unhealthy"
    Phase = "E"
  })
}

# 2d. Target 5xx. front-api: threshold 10 per 5 min sustained 15 min - the
# /api/app-status route 500s CONSTANTLY (STATUS_PAGE_API_TOKEN unset,
# tracked separately; 223 in 7d, hourly bursts to 21 - header fact 3), so a
# near-zero threshold would page on background noise; 10/5min is >20x the
# worst observed BURST rate and still far below a real everything-500s
# incident. Honest limit (also in the README): at beta traffic a pure-DB
# outage may not reach 10/5min on front-api - the DB-down signal is the
# connectors TG alarm above; this one catches volume breakage (floods,
# systematic route failures). connectors: baseline is literally 0 5xx in 7d
# (webhook path only), so 2 in 10 minutes is near-zero-tolerant and clean.
resource "aws_cloudwatch_metric_alarm" "tg_5xx_front_api" {
  alarm_name        = "${local.name_prefix}-front-api-target-5xx"
  alarm_description = "front-api served >= 10 target 5xx per 5 minutes, sustained 15 minutes. Threshold is deliberately above the constant /api/app-status 500 background (223/7d, bursts to 21/hour - STATUS_PAGE_API_TOKEN, tracked separately). WHAT TO DO: aws logs filter-log-events on the front-api group for the window; ALB access logs in the alb-logs bucket name the routes. Known constant: /api/app-status 500s - exclude it mentally before diagnosing."
  namespace         = "AWS/ApplicationELB"
  metric_name       = "HTTPCode_Target_5XX_Count"
  dimensions = {
    TargetGroup  = aws_lb_target_group.front_api.arn_suffix
    LoadBalancer = aws_lb.app.arn_suffix
  }
  statistic           = "Sum"
  period              = 300
  evaluation_periods  = 3
  datapoints_to_alarm = 3
  threshold           = 10
  comparison_operator = "GreaterThanOrEqualToThreshold"
  treat_missing_data  = "notBreaching"

  alarm_actions = local.alerts_actions
  ok_actions    = local.alerts_actions

  tags = merge(local.common_tags, {
    Name  = "${local.name_prefix}-front-api-target-5xx"
    Phase = "D"
  })
}

resource "aws_cloudwatch_metric_alarm" "tg_5xx_connectors" {
  alarm_name        = "${local.name_prefix}-connectors-target-5xx"
  alarm_description = "connectors served >= 2 target 5xx per 5 minutes (2 consecutive samples). Baseline is ZERO (7-day measured, webhook-only surface) - any pair of 5xx is news. WHAT TO DO: aws logs filter-log-events on the connectors group; webhook-provider retries will stack while it is down, so check whether the /ready DB signal fired too (that would make it a DB incident, not a webhook-handler bug)."
  namespace         = "AWS/ApplicationELB"
  metric_name       = "HTTPCode_Target_5XX_Count"
  dimensions = {
    TargetGroup  = aws_lb_target_group.connectors.arn_suffix
    LoadBalancer = aws_lb.app.arn_suffix
  }
  statistic           = "Sum"
  period              = 300
  evaluation_periods  = 2
  datapoints_to_alarm = 2
  threshold           = 2
  comparison_operator = "GreaterThanOrEqualToThreshold"
  treat_missing_data  = "notBreaching"

  alarm_actions = local.alerts_actions
  ok_actions    = local.alerts_actions

  tags = merge(local.common_tags, {
    Name  = "${local.name_prefix}-connectors-target-5xx"
    Phase = "D"
  })
}

# 2e. front-workers memory pressure - the pre-OOM early warning (the approved
# stretch item). The 2026-09-01 OOM loop walked MemoryUtilization to 99.49%
# of the 4096 MB task before each exit-137; normal avg-max is ~55%. 85% for
# 15 minutes catches the climb while there is still ~600 MB of headroom to
# diagnose in. NOTE: the metric exists WITHOUT Container Insights in this
# account (header fact 1); if it ever disappears, this alarm goes
# INSUFFICIENT_DATA (notBreaching) - the no-running-task and essential-exit
# alarms still cover the actual kill.
resource "aws_cloudwatch_metric_alarm" "front_workers_memory_high" {
  alarm_name        = "${local.name_prefix}-front-workers-memory-high"
  alarm_description = "front-workers memory utilization >= 85% of its 4096 MB task limit for 15 minutes (normal avg-max ~55%; the 2026-09-01 OOM loop peaked at 99.49%). The NODE_OPTIONS heap cap is 3072 - pressure above 85% means native/stack/buffers are eating the remainder, the pre-OOM signature. WHAT TO DO: this is the EARLY warning - the task has not died yet. Check what the workers are churning on (front-workers log group; retry storms against a down dependency are the known cause - check temporal FIRST per the incident playbook). An essential-exit page following this alarm is the OOM landing."
  namespace         = "AWS/ECS"
  metric_name       = "MemoryUtilization"
  dimensions = {
    ClusterName = aws_ecs_cluster.main.name
    ServiceName = aws_ecs_service.front_workers.name
  }
  statistic           = "Average"
  period              = 300
  evaluation_periods  = 3
  datapoints_to_alarm = 3
  threshold           = 85
  comparison_operator = "GreaterThanOrEqualToThreshold"
  treat_missing_data  = "notBreaching"

  alarm_actions = local.alerts_actions
  ok_actions    = local.alerts_actions

  tags = merge(local.common_tags, {
    Name  = "${local.name_prefix}-front-workers-memory-high"
    Phase = "D"
  })
}

# (3) The essential-exit page - the fastest alarm in the file and the one
# the outage lacked: front-workers OOM-looped (exit 137, ~every 4 minutes)
# for a day with nothing watching. This is EVENT-driven (not a polled
# metric): pages within seconds of any abnormal task death.
#
# Scope decisions (validated with `aws events test-event-pattern` against
# the incident's exact stop strings, 2026-09-02; proofs re-run per ticket):
#   - essential-exit-ANY (no containers.reason string matching): OOM is a
#     SUBSET of EssentialContainerExited, and any other crash loop (exit 1
#     env regression, panic, image-level fault) is equally page-worthy.
#   - Deploy stops never match: ECS stops old tasks with stopCode
#     UserInitiated ("Task stopped by deployment").
#   - Migration gate tasks never match: they run under family:* groups, and
#     the pattern enumerates service:* only (a failed gate already blocks
#     the deploy loudly; it does not need to page).
#   - group values DERIVE from local.d7_ecs_services (the resource map) so
#     the enumerated services are exactly the alarmed services - one list.
resource "aws_cloudwatch_event_rule" "essential_exit" {
  name        = "${local.name_prefix}-ecs-task-essential-exit"
  description = "Pages the alerts topic the moment ANY of the ${length(local.d7_ecs_services)} long-running ECS services loses a task to an essential-container exit (OOM, crash loop). Deploy stops and migration gate tasks are excluded by construction."

  event_pattern = jsonencode({
    source      = ["aws.ecs"]
    detail-type = ["ECS Task State Change"]
    detail = {
      clusterArn = [aws_ecs_cluster.main.arn]
      group      = [for svc in values(local.d7_ecs_services) : "service:${svc.name}"]
      lastStatus = ["STOPPED"]
      stopCode   = ["EssentialContainerExited"]
    }
  })

  tags = merge(local.common_tags, {
    Name  = "${local.name_prefix}-ecs-task-essential-exit"
    Phase = "D"
  })
}

# The SNS target with an input transformer: the raw ECS event is a large,
# deeply nested JSON blob nobody wants in an inbox. The transformer flattens
# it to the load-bearing incident fields (service, task ARN, stop reason,
# container exit code + container reason). No formatter Lambda: EventBridge
# does the shaping, the topic does the delivery.
#
# LIMITATION (documented, not fixable here): containers[0] is an ORDERING
# ASSUMPTION - ECS does not guarantee the essential-exited container is the
# first array element, and EventBridge input transformers cannot filter
# arrays (indexed access is the whole expressiveness). The PAGE always fires
# (the pattern matches on stopCode, not on the array); only the exit-code and
# container-reason fields in the text can land on the wrong container or
# render empty. Ground truth for a page: aws ecs describe-tasks on the task
# ARN (stopped tasks stay describable) names every container's exitCode.
resource "aws_cloudwatch_event_target" "essential_exit" {
  rule = aws_cloudwatch_event_rule.essential_exit.name
  arn  = aws_sns_topic.alerts.arn

  input_transformer {
    input_paths = {
      service  = "$.detail.group"
      taskarn  = "$.detail.taskArn"
      reason   = "$.detail.stoppedReason"
      exitcode = "$.detail.containers[0].exitCode"
      creason  = "$.detail.containers[0].reason"
    }
    # A quoted string: the SNS message body is this rendered template.
    input_template = "\"ALARM: essential container exited in <service> - task <taskarn> stopped: <reason> (container exit code <exitcode>, reason: <creason>). For workers OOM, check temporal first (the 2026-09-01 playbook, issue #17).\""
  }
}

# The topic's explicit policy. CRITICAL SHAPE (review P1): attaching an
# explicit aws_sns_topic_policy REPLACES the topic-owner default entirely -
# and two of this file's publishers hold NO IAM identity, so the default's
# disappearance would silently break them:
#   - CloudWatch alarms publish as the cloudwatch.amazonaws.com SERVICE
#     principal (scoped below by SourceAccount);
#   - EventBridge publishes as events.amazonaws.com (scoped by the one
#     rule's SourceArn).
# The canary Lambda's role is also covered explicitly (account root) for
# belt-and-braces, though a same-account IAM identity policy alone would
# already authorize it.
resource "aws_sns_topic_policy" "alerts" {
  arn = aws_sns_topic.alerts.arn

  policy = jsonencode({
    Version = "2012-10-17"
    Statement = [
      {
        Sid       = "AllowAccountRoot"
        Effect    = "Allow"
        Principal = { AWS = "arn:aws:iam::${data.aws_caller_identity.current.account_id}:root" }
        Action    = ["sns:Publish", "sns:Subscribe"]
        Resource  = aws_sns_topic.alerts.arn
      },
      {
        Sid       = "AllowCloudWatchAlarmsPublish"
        Effect    = "Allow"
        Principal = { Service = "cloudwatch.amazonaws.com" }
        Action    = "sns:Publish"
        Resource  = aws_sns_topic.alerts.arn
        Condition = {
          StringEquals = {
            "aws:SourceAccount" = data.aws_caller_identity.current.account_id
          }
        }
      },
      {
        Sid       = "AllowEventBridgeEssentialExitPublish"
        Effect    = "Allow"
        Principal = { Service = "events.amazonaws.com" }
        Action    = "sns:Publish"
        Resource  = aws_sns_topic.alerts.arn
        Condition = {
          StringEquals = {
            "aws:SourceArn" = aws_cloudwatch_event_rule.essential_exit.arn
          }
        }
      },
      {
        # AWS Budgets publishes as the budgets.amazonaws.com SERVICE
        # principal with no IAM identity (#313) — same class as the CloudWatch
        # statement above; SourceAccount-scoped.
        Sid       = "AllowBudgetsPublish"
        Effect    = "Allow"
        Principal = { Service = "budgets.amazonaws.com" }
        Action    = "sns:Publish"
        Resource  = aws_sns_topic.alerts.arn
        Condition = {
          StringEquals = {
            "aws:SourceAccount" = data.aws_caller_identity.current.account_id
          }
        }
      },
    ]
  })
}

# (4) The temporal readiness canary - the incident-class detector. No
# liveness surface can see "temporal RUNNING but DB-dead" (verified against
# the 1.25.2 server source: there is NO HTTP /health; the gRPC health
# protocol is process-up only), so detection has to BE a real API round
# trip. This Lambda makes one every 5 minutes against DescribeNamespace -
# an uncached metadata-manager SQL read - and pages on the healthy->fail
# transition (one page per outage, recovery note on the way back up; state
# in the SSM parameter below).
locals {
  # Same host as local.temporal_address_dns (the Cloud Map name), different
  # PORT: 7233 is the gRPC frontend; the HTTP API (grpc-gateway) listens on
  # the frontend rpc httpPort - 7243 under the temporalio/server docker
  # default config we run (verified in the 1.25.2 docker config template;
  # enabled unless explicitly disabled, which our env does not do).
  # SINGLE SOURCE: the temporal_task SG ingress in temporal.tf reads this
  # local too - the probe endpoint and the firewall rule cannot drift.
  temporal_http_api_port = 7243

  temporal_http_api_endpoint = "http://${split(":", local.temporal_address_dns)[0]}:${local.temporal_http_api_port}"
}

resource "aws_cloudwatch_log_group" "temporal_canary" {
  name              = "/aws/lambda/${local.name_prefix}-temporal-canary"
  retention_in_days = 30

  tags = merge(local.common_tags, {
    Name  = "${local.name_prefix}-temporal-canary-logs"
    Phase = "D"
  })
}

# Last-notified state ("healthy" | "failing"). Terraform creates it; the
# Lambda's put_parameter owns it afterwards - ignoring value keeps the plan
# clean through runtime transitions (a mid-outage plan must not show drift).
resource "aws_ssm_parameter" "temporal_canary_state" {
  name        = "/${local.name_prefix}/alarms/temporal-canary-state"
  description = "D7 temporal canary state - owned by the Lambda at runtime, seeded by Terraform once. Not a secret."
  type        = "String"
  value       = "healthy"

  lifecycle {
    ignore_changes = [value]
  }

  tags = merge(local.common_tags, {
    Name  = "${local.name_prefix}-temporal-canary-state"
    Phase = "D"
  })
}

# Exactly-scoped role in the rotation-Lambda (#151) style: own logs (with
# CreateLogGroup - the 2026-09-01 lesson: a missing group + missing
# permission made the rotation Lambda fail INVISIBLY), publish to exactly
# the alerts topic, and read/write exactly the one state parameter.
resource "aws_iam_role" "temporal_canary" {
  name               = "${local.name_prefix}-temporal-canary"
  assume_role_policy = data.aws_iam_policy_document.lambda_assume.json

  tags = merge(local.common_tags, {
    Name  = "${local.name_prefix}-temporal-canary"
    Phase = "D"
  })
}

resource "aws_iam_role_policy" "temporal_canary" {
  name = "${local.name_prefix}-temporal-canary"
  role = aws_iam_role.temporal_canary.id

  policy = jsonencode({
    Version = "2012-10-17"
    Statement = [
      {
        Sid    = "WriteOwnLogs"
        Effect = "Allow"
        Action = [
          "logs:CreateLogGroup",
          "logs:CreateLogStream",
          "logs:PutLogEvents",
        ]
        Resource = [
          aws_cloudwatch_log_group.temporal_canary.arn,
          "${aws_cloudwatch_log_group.temporal_canary.arn}:*",
        ]
      },
      {
        Sid      = "PublishAlerts"
        Effect   = "Allow"
        Action   = ["sns:Publish"]
        Resource = aws_sns_topic.alerts.arn
      },
      {
        Sid      = "ReadWriteCanaryState"
        Effect   = "Allow"
        Action   = ["ssm:GetParameter", "ssm:PutParameter"]
        Resource = aws_ssm_parameter.temporal_canary_state.arn
      },
      {
        # VPC-ATTACHED LAMBDA CONTRACT (live-learned at the D7 apply:
        # CreateFunction 400s with "execution role does not have permissions
        # to call CreateNetworkInterface on EC2" without this). Lambda's
        # hyperplane creates/deletes the function's ENIs AS THIS ROLE, and
        # the ENI ARNs do not exist before creation - so unlike every other
        # statement here, the resource CANNOT be pre-named. This is the same
        # accepted class as ecr:GetAuthorizationToken in d2_execution (a
        # global/no-resource API): "*" scoped to exactly the three actions
        # of the documented contract, nothing else.
        Sid    = "ManageVpcNetworkInterfaces"
        Effect = "Allow"
        Action = [
          "ec2:CreateNetworkInterface",
          "ec2:DescribeNetworkInterfaces",
          "ec2:DeleteNetworkInterface",
        ]
        Resource = "*"
      },
    ]
  })
}

# The canary's ENI SG: no ingress (nothing calls INTO the canary), all
# egress (DNS + the temporal HTTP API in-VPC; SNS/SSM via the private
# subnets' NAT - no VPC endpoint needed at one probe per 5 minutes).
resource "aws_security_group" "temporal_canary" {
  name        = "${local.name_prefix}-temporal-canary"
  description = "Egress-only SG for the ${local.name_prefix} temporal readiness canary Lambda (D7)."
  vpc_id      = aws_vpc.main.id

  egress {
    description = "All egress (temporal HTTP API in-VPC; SNS/SSM via NAT; DNS)"
    from_port   = 0
    to_port     = 0
    protocol    = "-1"
    cidr_blocks = ["0.0.0.0/0"]
  }

  tags = merge(local.common_tags, {
    Name  = "${local.name_prefix}-temporal-canary"
    Phase = "D"
  })
}

data "archive_file" "temporal_canary" {
  type        = "zip"
  source_file = "${path.module}/lambda/temporal_canary.py"
  output_path = "${path.module}/.terraform/tmp/temporal_canary.zip"
}

resource "aws_lambda_function" "temporal_canary" {
  function_name = "${local.name_prefix}-temporal-canary"
  role          = aws_iam_role.temporal_canary.arn

  runtime       = "python3.13"
  handler       = "temporal_canary.handler"
  architectures = ["arm64"]

  filename         = data.archive_file.temporal_canary.output_path
  source_code_hash = data.archive_file.temporal_canary.output_base64sha256

  timeout     = 20
  memory_size = 128

  environment {
    variables = {
      TEMPORAL_HTTP_API_ENDPOINT = local.temporal_http_api_endpoint
      TEMPORAL_NAMESPACE         = "default"
      ALERTS_TOPIC_ARN           = aws_sns_topic.alerts.arn
      CANARY_STATE_PARAMETER     = aws_ssm_parameter.temporal_canary_state.name
      PROBE_TIMEOUT_SECONDS      = "5"
    }
  }

  # IN the VPC: temporal.prossima.internal is Cloud Map PRIVATE DNS - it
  # resolves only through the VPC resolver, so the canary must hold an ENI
  # in the private subnets (SNS/SSM then egress via those subnets' NAT).
  vpc_config {
    subnet_ids         = aws_subnet.private[*].id
    security_group_ids = [aws_security_group.temporal_canary.id]
  }

  # First-boot lesson (C5): the role POLICY must exist before the function
  # can use its grants - order the dependency explicitly.
  depends_on = [aws_iam_role_policy.temporal_canary]

  tags = merge(local.common_tags, {
    Name  = "${local.name_prefix}-temporal-canary"
    Phase = "D"
  })
}

# Classic EventBridge + rate, NOT EventBridge Scheduler: GEN1 - this is the
# exact shape of the existing temporal-db-rotation rule in temporal.tf.
resource "aws_cloudwatch_event_rule" "temporal_canary" {
  name                = "${local.name_prefix}-temporal-canary"
  description         = "Runs the temporal readiness canary every 5 minutes (D7, issue #155): one real DescribeNamespace round trip against the temporal HTTP API."
  schedule_expression = "rate(5 minutes)"

  tags = merge(local.common_tags, {
    Name  = "${local.name_prefix}-temporal-canary"
    Phase = "D"
  })
}

resource "aws_cloudwatch_event_target" "temporal_canary" {
  rule = aws_cloudwatch_event_rule.temporal_canary.name
  arn  = aws_lambda_function.temporal_canary.arn
}

resource "aws_lambda_permission" "temporal_canary" {
  statement_id  = "AllowEventBridgeTemporalCanary"
  action        = "lambda:InvokeFunction"
  function_name = aws_lambda_function.temporal_canary.function_name
  principal     = "events.amazonaws.com"
  source_arn    = aws_cloudwatch_event_rule.temporal_canary.arn
}

# Monitoring-of-monitoring: if the canary itself cannot RUN (role drift,
# ENI trouble, code error), it silently stops protecting us - so its own
# error count pages too (distinct from a canary page, which means TEMPORAL
# is down). 3 in an hour: the schedule is 12/hour, so this tolerates a
# single stray failure while catching any real breakage inside the hour.
resource "aws_cloudwatch_metric_alarm" "canary_lambda_errors" {
  alarm_name        = "${local.name_prefix}-canary-lambda-errors"
  alarm_description = "The temporal canary Lambda itself is erroring (>= 3 in the last hour; it runs 12x/hour). This is the MONITOR failing, not temporal: with the canary dead, the DB-dead-while-RUNNING incident class (2026-09-01) is dark again. WHAT TO DO: aws logs filter-log-events --log-group-name ${aws_cloudwatch_log_group.temporal_canary.name}; check the function's last error (role/ENI/code), and until it is fixed treat temporal health as manually unverified."
  namespace         = "AWS/Lambda"
  metric_name       = "Errors"
  dimensions = {
    FunctionName = aws_lambda_function.temporal_canary.function_name
  }
  statistic           = "Sum"
  period              = 3600
  evaluation_periods  = 1
  threshold           = 3
  comparison_operator = "GreaterThanOrEqualToThreshold"
  treat_missing_data  = "notBreaching"

  alarm_actions = local.alerts_actions
  ok_actions    = local.alerts_actions

  tags = merge(local.common_tags, {
    Name  = "${local.name_prefix}-canary-lambda-errors"
    Phase = "D"
  })
}
