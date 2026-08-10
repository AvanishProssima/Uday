# A single customer-managed CMK (KMS) used as the default encryption key for
# every resource that supports SSE-KMS in this foundation: CloudTrail logs,
# the tfstate-style operational buckets, VPC Flow Logs, and (Phase B3) ECR.
# Phase C re-uses it for RDS/ElastiCache/OpenSearch; Phase C6 for the 9 app
# buckets. Keeping one key here avoids a key-per-service sprawl and lets the
# Phase F cost-allocation tags roll up under one ARN.

resource "aws_kms_key" "foundation" {
  description             = "${local.name_prefix} foundation CMK — CloudTrail, ops buckets, ECR, VPC flow logs."
  deletion_window_in_days = 30
  enable_key_rotation     = true

  # Multi-region is OFF by intent: single-region v1 (plan §Decisions).
  multi_region = false

  # Key policy (least-privilege):
  #  1) Account root retains kms:* (the implicit access the key gets without a
  #     policy; stated explicitly so removing other statements can't lock us
  #     out).
  #  2) CloudTrail may GenerateDataKey*/DescribeKey so it can encrypt log
  #     objects in the trail bucket. Scoped by the trail ARN
  #     (aws:SourceArn) — the recommended least-privilege shape; it also covers
  #     organization-trail member-account delivery because the trail ARN is the
  #     single management-account-owned trail (B1).
  # The trail ARN is referenced as a string local (not aws_cloudtrail.main.arn)
  # to avoid a policy→trail→key dependency cycle; see locals.cloudtrail_arn.
  policy = jsonencode({
    Version = "2012-10-17"
    Statement = [
      {
        Sid       = "RootAccountAdmin"
        Effect    = "Allow"
        Principal = { AWS = "arn:aws:iam::${data.aws_caller_identity.current.account_id}:root" }
        Action    = "kms:*"
        Resource  = "*"
      },
      {
        Sid       = "CloudTrailEncryptLogs"
        Effect    = "Allow"
        Principal = { Service = "cloudtrail.amazonaws.com" }
        Action = [
          "kms:GenerateDataKey*",
          "kms:DescribeKey",
        ]
        Resource = "*"
        Condition = {
          StringEquals = {
            "aws:SourceArn" = local.cloudtrail_arn
          }
        }
      },
    ]
  })

  tags = local.common_tags
}

resource "aws_kms_alias" "foundation" {
  name          = "alias/${local.name_prefix}-foundation"
  target_key_id = aws_kms_key.foundation.key_id
}
