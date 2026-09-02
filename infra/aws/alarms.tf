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
# this file publishes to. NO topic policy is attached here: same-account
# publishers (CloudWatch alarms; the canary Lambda's role via its identity
# policy + SNS owner-default) need none, and the one service-principal
# publisher (EventBridge, section 3) only exists once its rule does - its
# SourceArn-scoped grant lives with the rule to keep the dependency graph
# acyclic without string-literal ARNs.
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
