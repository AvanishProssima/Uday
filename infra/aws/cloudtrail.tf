# CloudTrail — organization-wide API audit trail. A single organization trail
# (is_organization_trail = true) owned by the management account delivers logs
# for every member account into one bucket encrypted with the foundation CMK.
# Logs Insights + management events (data events added in Phase F if needed for
# S3 access auditing).
#
# Org-trail requirement: Terraform MUST run in the AWS Organizations management
# (or CloudTrail delegated-administrator) account — only that account can own an
# organization trail. organization_id and organization_management_account_id are
# required inputs (no default) so a plan can't silently run against the wrong Org.

resource "aws_cloudtrail" "main" {
  name                          = "${local.name_prefix}-trail"
  s3_bucket_name                = aws_s3_bucket.cloudtrail.id
  s3_key_prefix                 = "cloudtrail"
  include_global_service_events = true
  is_multi_region_trail         = true
  is_organization_trail         = true
  enable_logging                = true
  kms_key_id                    = aws_kms_key.foundation.arn

  # Insight selectors are a cheap win for anomalous-API detection.
  insight_selector {
    insight_type = "ApiCallRateInsight"
  }

  depends_on = [
    aws_s3_bucket_policy.cloudtrail,
    aws_s3_bucket_public_access_block.cloudtrail,
  ]

  tags = local.common_tags
}

# CloudTrail bucket. Public-access-blocked, SSE-KMS, versioned, TLS-only.
resource "aws_s3_bucket" "cloudtrail" {
  bucket = "${local.name_prefix}-cloudtrail-${data.aws_caller_identity.current.account_id}"

  tags = merge(local.common_tags, {
    Name = "${local.name_prefix}-cloudtrail"
  })
}

resource "aws_s3_bucket_ownership_controls" "cloudtrail" {
  bucket = aws_s3_bucket.cloudtrail.id

  rule {
    object_ownership = "BucketOwnerPreferred"
  }
}

resource "aws_s3_bucket_versioning" "cloudtrail" {
  bucket = aws_s3_bucket.cloudtrail.id

  versioning_configuration {
    status = "Enabled"
  }
}

resource "aws_s3_bucket_server_side_encryption_configuration" "cloudtrail" {
  bucket = aws_s3_bucket.cloudtrail.id

  rule {
    apply_server_side_encryption_by_default {
      sse_algorithm     = "aws:kms"
      kms_master_key_id = aws_kms_key.foundation.arn
    }
  }
}

resource "aws_s3_bucket_public_access_block" "cloudtrail" {
  bucket                  = aws_s3_bucket.cloudtrail.id
  block_public_acls       = true
  block_public_policy     = true
  ignore_public_acls      = true
  restrict_public_buckets = true
}

# CloudTrail requires the bucket policy to grant it s3:GetBucketAcl +
# s3:PutObject. For an organization trail the AWS-recommended shape scopes
# delivery by the trail ARN (aws:SourceArn), the Org ID (aws:SourceOrgID), and
# the management account (aws:SourceAccount), and the PutObject resource uses
# the org-id prefix so member-account logs land under
# .../AWSLogs/<org-id>/* (not a single account). Verified against the
# CloudTrail organization-trail docs.
resource "aws_s3_bucket_policy" "cloudtrail" {
  bucket = aws_s3_bucket.cloudtrail.id

  policy = jsonencode({
    Version = "2012-10-17"
    Statement = [
      {
        Sid       = "AWSCloudTrailAclCheck"
        Effect    = "Allow"
        Principal = { Service = "cloudtrail.amazonaws.com" }
        Action    = "s3:GetBucketAcl"
        Resource  = aws_s3_bucket.cloudtrail.arn
        Condition = {
          StringEquals = {
            "aws:SourceArn"     = local.cloudtrail_arn
            "aws:SourceAccount" = var.organization_management_account_id
            "aws:SourceOrgID"   = var.organization_id
          }
        }
      },
      {
        Sid       = "AWSCloudTrailWrite"
        Effect    = "Allow"
        Principal = { Service = "cloudtrail.amazonaws.com" }
        Action    = "s3:PutObject"
        Resource  = "${aws_s3_bucket.cloudtrail.arn}/cloudtrail/AWSLogs/${var.organization_id}/*"
        Condition = {
          StringEquals = {
            "s3:x-amz-acl"      = "bucket-owner-full-control"
            "aws:SourceArn"     = local.cloudtrail_arn
            "aws:SourceAccount" = var.organization_management_account_id
            "aws:SourceOrgID"   = var.organization_id
          }
        }
      },
    ]
  })
}

resource "aws_s3_bucket_lifecycle_configuration" "cloudtrail" {
  bucket = aws_s3_bucket.cloudtrail.id

  rule {
    id     = "transition-and-expire"
    status = "Enabled"

    filter {
      prefix = ""
    }

    transition {
      days          = 90
      storage_class = "INTELLIGENT_TIERING"
    }

    expiration {
      days = var.cloudtrail_s3_retention_days
    }

    # Bound noncurrent (prior) versions too. The bucket is versioned, so
    # expiring only the current version leaves delete markers / superseded
    # versions behind indefinitely. noncurrent_version_expiration retires them
    # on the same cadence (B2 — bounded retention).
    noncurrent_version_expiration {
      noncurrent_days = var.cloudtrail_s3_retention_days
    }
  }
}
