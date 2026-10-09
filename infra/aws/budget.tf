# ---------------------------------------------------------------------------
# Cost drift tripwire (#313, Oct 2026 cost program spec #312).
#
# The org has 18 operational alarms and had ZERO cost alarms — the gross
# run-rate drifted +$112/mo in three weeks (Sep-Oct 2026) with nothing
# paging. This budget closes that gap: both actual and forecast monthly
# spend page the SAME confirmed email inbox as every ops alarm (the D7
# alerts SNS topic).
#
# Numbers: pre-program prod-account run-rate was $1,583/mo gross
# (RECORD_TYPE=Usage, credits excluded); the program targets ~$855/mo.
# $1,200 sits ~40% above target — high enough never to cry wolf at normal
# month-to-month noise, low enough to catch drift LONG before it compounds.
# The cost_types block below is what makes this a GROSS tripwire: credits
# and refunds are excluded from the tracked spend, matching the CE
# RECORD_TYPE=Usage measurement seam.
# ---------------------------------------------------------------------------

resource "aws_budgets_budget" "gross_monthly" {
  # (No `description` argument on this resource in provider v6; the context
  # lives in the header comment above + the tags.)
  name = "${local.name_prefix}-gross-monthly-cost"

  budget_type  = "COST"
  limit_amount = "1200"
  limit_unit   = "USD"
  time_unit    = "MONTHLY"

  # GROSS spend, not net (review catch on PR #314): AWS Budgets defaults
  # include_credit/include_refund to TRUE, and this org's promotional
  # credits have historically offset ~100% of usage — with the defaults the
  # ACTUAL>100% notification would never fire while credits last, defeating
  # the tripwire. Exclude the credit/refund lines so the budget tracks the
  # same gross number the cost program manages.
  cost_types {
    include_credit = false
    include_refund = false
  }

  notification {
    notification_type         = "ACTUAL"
    comparison_operator       = "GREATER_THAN"
    threshold                 = 100
    threshold_type            = "PERCENTAGE"
    subscriber_sns_topic_arns = [aws_sns_topic.alerts.arn]
  }

  notification {
    notification_type         = "FORECASTED"
    comparison_operator       = "GREATER_THAN"
    threshold                 = 100
    threshold_type            = "PERCENTAGE"
    subscriber_sns_topic_arns = [aws_sns_topic.alerts.arn]
  }

  tags = merge(local.common_tags, {
    Name = "${local.name_prefix}-gross-monthly-cost"
  })
}
