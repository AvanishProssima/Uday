# Phase C6 — the 9 application S3 buckets (versioned, SSE-KMS, TLS-only).
#
# 8 are consumed by front/lib/file_storage/config.ts (STORAGE_BACKEND=s3):
#   DUST_UPLOAD_BUCKET (public-DELIVERY via C7 CloudFront+OAC — the bucket
#     itself keeps public-access-block ON; nothing is served directly),
#   DUST_PRIVATE_UPLOADS_BUCKET, DUST_UPSERT_QUEUE_BUCKET,
#   DUST_DATA_SOURCES_BUCKET, DUST_WEBHOOK_REQUESTS_BUCKET,
#   DUST_LLM_TRACES_BUCKET, DUST_POKE_USER_CONFIG_BUCKET, DUST_TABLES_BUCKET.
# 1 is consumed by egress-proxy (Rust): EGRESS_PROXY_POLICY_BUCKET (not
#   exercised until E6 — created now for parity).
#
# Versioning is REQUIRED for getSortedFileVersions parity (the Phase A S3
# handle lists object versions; GCS generations map 1:1). Encryption uses the
# foundation CMK (one key to rotate/audit). TLS-only via a deny-unsecure
# transport bucket policy. The IAM policy scoping the future front task role
# (D2) to the 9 is created here; attachment happens in D2 when the role exists.

locals {
  # purpose → env var (D2 wires the env values to these bucket names).
  app_buckets = {
    uploads          = "DUST_UPLOAD_BUCKET"
    private-uploads  = "DUST_PRIVATE_UPLOADS_BUCKET"
    upsert-queue     = "DUST_UPSERT_QUEUE_BUCKET"
    data-sources     = "DUST_DATA_SOURCES_BUCKET"
    webhook-requests = "DUST_WEBHOOK_REQUESTS_BUCKET"
    llm-traces       = "DUST_LLM_TRACES_BUCKET"
    poke-user-config = "DUST_POKE_USER_CONFIG_BUCKET"
    tables           = "DUST_TABLES_BUCKET"
    egress-policy    = "EGRESS_PROXY_POLICY_BUCKET"
  }
}

resource "aws_s3_bucket" "app" {
  for_each = local.app_buckets

  bucket = "${local.name_prefix}-${each.key}-${data.aws_caller_identity.current.account_id}"

  tags = merge(local.common_tags, {
    Name  = "${local.name_prefix}-${each.key}"
    Phase = "C"
  })
}

resource "aws_s3_bucket_public_access_block" "app" {
  for_each = local.app_buckets

  bucket = aws_s3_bucket.app[each.key].id

  block_public_acls       = true
  block_public_policy     = true
  ignore_public_acls      = true
  restrict_public_buckets = true
}

# Versioning: REQUIRED for getSortedFileVersions parity (versioned-bucket
# contract proven by the Phase A live S3 suite, 2026-08-11).
resource "aws_s3_bucket_versioning" "app" {
  for_each = local.app_buckets

  bucket = aws_s3_bucket.app[each.key].id

  versioning_configuration {
    status = "Enabled"
  }
}

resource "aws_s3_bucket_server_side_encryption_configuration" "app" {
  for_each = local.app_buckets

  bucket = aws_s3_bucket.app[each.key].id

  rule {
    apply_server_side_encryption_by_default {
      sse_algorithm     = "aws:kms"
      kms_master_key_id = aws_kms_key.foundation.arn
    }
  }
}

# TLS-only: refuse any non-https request. Principal "*" + explicit Deny —
# this is the standard secure-transport pattern and does not grant anything.
resource "aws_s3_bucket_policy" "app" {
  for_each = local.app_buckets

  bucket = aws_s3_bucket.app[each.key].id

  policy = jsonencode({
    Version = "2012-10-17"
    Statement = [
      {
        Sid       = "DenyInsecureTransport"
        Effect    = "Deny"
        Principal = "*"
        Action    = "s3:*"
        Resource = [
          aws_s3_bucket.app[each.key].arn,
          "${aws_s3_bucket.app[each.key].arn}/*",
        ]
        Condition = {
          Bool = {
            "aws:SecureTransport" = "false"
          }
        }
      },
    ]
  })

  depends_on = [aws_s3_bucket_public_access_block.app]
}

# Task-role access policy, scoped to the 9 (TICKET-C6). The role itself lands
# in D2 — attach this policy then; created now so the scoping is reviewed with
# the buckets. Full object CRUD + versioning ops (the storage backend uses
# versioned put/delete/list). KMS actions on the foundation key are required
# for SSE-KMS objects; the key is shared (same posture as every other
# foundation consumer). Egress-policy is included per the ticket's "scoped to
# the 9"; tighten to read-only for the front role in E6 if desired.
resource "aws_iam_policy" "front_task_s3" {
  name        = "${local.name_prefix}-front-task-s3"
  description = "front task role access to the 9 C6 app buckets (+ foundation CMK for SSE-KMS)."

  policy = jsonencode({
    Version = "2012-10-17"
    Statement = [
      {
        Sid    = "AppBucketsObjectAccess"
        Effect = "Allow"
        Action = [
          "s3:GetObject",
          "s3:PutObject",
          "s3:DeleteObject",
          "s3:ListBucket",
          "s3:GetBucketLocation",
          "s3:GetObjectVersion",
          "s3:DeleteObjectVersion",
          "s3:ListBucketVersions",
        ]
        Resource = concat(
          [for b in aws_s3_bucket.app : b.arn],
          [for b in aws_s3_bucket.app : "${b.arn}/*"],
        )
      },
      {
        Sid      = "FoundationKmsForSseS3"
        Effect   = "Allow"
        Action   = ["kms:Decrypt", "kms:GenerateDataKey"]
        Resource = [aws_kms_key.foundation.arn]
      },
    ]
  })

  tags = merge(local.common_tags, {
    Phase = "C"
  })
}
