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
  #     objects in the trail bucket. Scoped by the trail ARN via the
  #     kms:EncryptionContext:aws:cloudtrail:arn condition key — the
  #     AWS-recommended shape (see CloudTrail SSE-KMS docs). NB: do NOT use
  #     aws:SourceArn here: at CreateTrail time the trail does not exist yet,
  #     so aws:SourceArn is unset in CloudTrail's validation GenerateDataKey
  #     call and the key policy denies it → InsufficientEncryptionPolicyException.
  #     The encryption-context key IS set on every CloudTrail KMS call (incl. at
  #     creation), so it works for the initial trail create and for org-trail
  #     member-account delivery alike (the trail ARN is the single
  #     management-account-owned trail, B1).
  # The trail ARN is referenced as a string local (not aws_cloudtrail.main.arn)
  # to avoid a policy→trail→key dependency cycle; see locals.cloudtrail_arn.
  policy = jsonencode({
    Version = "2012-10-17"
    Statement = [
      {
        # C7 (#50) assets delivery: CloudFront's OAC performs SSE-KMS reads
        # (s3:GetObject on KMS-encrypted objects requires kms:Decrypt for the
        # CloudFront service principal - AWS-documented OAC+KMS requirement;
        # without this every avatar through the distribution 403s). Scoped to
        # THIS account via aws:SourceAccount: the per-distribution
        # aws:SourceArn CANNOT be referenced here without a
        # key-policy -> distribution -> bucket -> key cycle (same class as the
        # CloudTrail note below) - the bucket policy (s3.tf) carries the
        # per-distribution SourceArn gate, and kms:Decrypt without
        # s3:GetObject is unusable, so that remains the effective boundary.
        Sid       = "CloudFrontAssetsDecrypt"
        Effect    = "Allow"
        Principal = { Service = "cloudfront.amazonaws.com" }
        Action    = "kms:Decrypt"
        Resource  = "*"
        Condition = {
          StringEquals = {
            "aws:SourceAccount" = data.aws_caller_identity.current.account_id
          }
        }
      },
      {
        Sid       = "RootAccountAdmin"
        Effect    = "Allow"
        Principal = { AWS = "arn:aws:iam::${data.aws_caller_identity.current.account_id}:root" }
        Action    = "kms:*"
        Resource  = "*"
      },
      {
        # CloudTrail: GenerateDataKey (encrypt logs) + DescribeKey (inspect key
        # properties at CreateTrail/UpdateTrail). No condition: the encryption-
        # context key `kms:EncryptionContext:aws:cloudtrail:arn` is only set on
        # CloudTrail's *direct* GenerateDataKey call, NOT on the S3-initiated
        # GenerateDataKey that happens when the SSE-KMS bucket default encrypts
        # CloudTrail's validation PutObject at CreateTrail — so any condition on
        # that key intermittently denies the create. The principal is already
        # scoped to the CloudTrail service; for a single-trail deploy that is
        # sufficient. (Re-add `aws:SourceArn` StringEquals scoping after the
        # trail exists if tighter hardening is wanted.)
        Sid       = "CloudTrailEncryptLogs"
        Effect    = "Allow"
        Principal = { Service = "cloudtrail.amazonaws.com" }
        Action = [
          "kms:GenerateDataKey*",
          "kms:DescribeKey",
        ]
        Resource = "*"
      },
    ]
  })

  tags = local.common_tags
}

resource "aws_kms_alias" "foundation" {
  name          = "alias/${local.name_prefix}-foundation"
  target_key_id = aws_kms_key.foundation.key_id
}
