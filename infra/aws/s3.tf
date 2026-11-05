# Phase C6 — the 9 application S3 buckets (versioned, SSE-KMS, TLS-only).
#
# 8 are consumed by front/lib/file_storage/config.ts (STORAGE_BACKEND=s3):
#   UDAY_UPLOAD_BUCKET (public-DELIVERY via C7 CloudFront+OAC — the bucket
#     itself keeps public-access-block ON; nothing is served directly),
#   UDAY_PRIVATE_UPLOADS_BUCKET, UDAY_UPSERT_QUEUE_BUCKET,
#   UDAY_DATA_SOURCES_BUCKET, UDAY_WEBHOOK_REQUESTS_BUCKET,
#   UDAY_LLM_TRACES_BUCKET, UDAY_POKE_USER_CONFIG_BUCKET, UDAY_TABLES_BUCKET.
# 1 is consumed by BOTH front AND the egress-proxy (Rust, E6): 
#   EGRESS_PROXY_POLICY_BUCKET. Flow direction (corrected at E6, #26 — the
#   original comment here had it INVERTED): front WRITES the policy objects
#   (egress_policy.ts writeWorkspacePolicy/writeOwnerPolicy via the s3
#   storage backend, STORAGE_BACKEND=s3 on the front task defs) and the
#   Rust proxy READS them (its policy provider is a GET-only GetObject
#   client; it never writes). E6 lights it up.
#
# Versioning is REQUIRED for getSortedFileVersions parity (the Phase A S3
# handle lists object versions; GCS generations map 1:1) — but unbounded
# versioning keeps every superseded version forever, so the lifecycle rules
# below expire NONCURRENT versions only (current objects are app-managed).
# Encryption uses the foundation CMK (one key to rotate/audit) with bucket
# keys enabled (write-heavy buckets would otherwise pay per-object KMS
# request cost). TLS-only via a deny-unsecure transport bucket policy. The
# IAM policy scoping the future front task role (D2) to the 9 is created
# here; attachment happens in D2 when the role exists.

locals {
  # purpose → env var (D2 wires the env values to these bucket names; the
  # app_bucket_names / app_bucket_env_vars outputs carry this map to D2).
  app_buckets = {
    uploads          = "UDAY_UPLOAD_BUCKET"
    private-uploads  = "UDAY_PRIVATE_UPLOADS_BUCKET"
    upsert-queue     = "UDAY_UPSERT_QUEUE_BUCKET"
    data-sources     = "UDAY_DATA_SOURCES_BUCKET"
    webhook-requests = "UDAY_WEBHOOK_REQUESTS_BUCKET"
    llm-traces       = "UDAY_LLM_TRACES_BUCKET"
    poke-user-config = "UDAY_POKE_USER_CONFIG_BUCKET"
    tables           = "UDAY_TABLES_BUCKET"
    # #88: core's table-updates replay files (written by the upsert APIs,
    # consumed+deleted by the background worker). CORE-owned: excluded from
    # the front write list below.
    table-updates = "UDAY_TABLE_UPDATES_BUCKET"
    egress-policy = "EGRESS_PROXY_POLICY_BUCKET"
  }

  # Buckets the front task may WRITE to. egress-policy is excluded from the
  # broad CRUD list and carries its own statement below: front writes ONLY
  # the policy objects there (egress_policy.ts) while the Rust egress-proxy
  # reads them (E6, #26) - the statement keeps that scoping explicit instead
  # of folding it into the general CRUD grant.
  front_crud_bucket_keys = [
    for k in keys(local.app_buckets) : k if k != "egress-policy" && k != "table-updates"
  ]

  # D0 (#53): the two CONNECTORS buckets (github repo tmp-sync incl. the
  # microsoft delta files, and the webhook-router config with its
  # optimistically-locked JSON). The connectors storage facade
  # (connectors/src/lib/file_storage.ts) reads these env vars; the env-var
  # NAMES stay as today (GCP_* naming is historical — renaming them is an
  # app-side change outside D0's scope).
  connectors_buckets = {
    tmp-sync              = "UDAY_TMP_SYNC_BUCKET_NAME"
    webhook-router-config = "GCP_WEBHOOK_ROUTER_CONFIG_BUCKET"
  }
}

resource "aws_s3_bucket" "app" {
  for_each = local.app_buckets

  bucket = "${local.name_prefix}-${each.key}-${data.aws_caller_identity.current.account_id}"

  tags = merge(local.common_tags, {
    Name  = "${local.name_prefix}-${each.key}"
    Phase = "C"
  })

  # prevent_destroy must be a literal bool (Terraform forbids a variable
  # here; applies to every for_each instance). These buckets hold
  # irreplaceable app data (private-uploads, data-sources, tables, ...) and
  # a renamed app_buckets key would otherwise be a SILENT destroy+recreate
  # of that bucket and every versioned object in it. To destroy for a
  # greenfield teardown, flip this to false IN CODE (the break-glass) — see
  # README "Teardown". Mirrors rds.tf / elasticache.tf.
  lifecycle {
    prevent_destroy = true
  }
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

    # Bucket keys cut the per-object KMS request cost of SSE-KMS on these
    # write-heavy buckets (the tradeoff — a plaintext bucket key wrapped by
    # the CMK — is the documented AWS recommendation and acceptable here).
    bucket_key_enabled = true
  }
}

# Version growth bound (#64): required versioning keeps every superseded
# version forever, which grows unbounded on write-heavy buckets
# (llm-traces, webhook-requests, upsert-queue). NONCURRENT versions expire
# after var.app_s3_noncurrent_version_retention_days (30 default); current
# objects are NEVER expired here — the apps manage their own object
# lifetimes. Same pattern as the CloudTrail bucket's lifecycle bound.
# Incomplete multipart uploads are aborted so failed large uploads
# (data-sources) don't linger as invisible storage.
resource "aws_s3_bucket_lifecycle_configuration" "app" {
  for_each = local.app_buckets

  bucket = aws_s3_bucket.app[each.key].id

  rule {
    id     = "expire-noncurrent-versions"
    status = "Enabled"

    filter {}

    noncurrent_version_expiration {
      noncurrent_days = var.app_s3_noncurrent_version_retention_days
    }

    abort_incomplete_multipart_upload {
      days_after_initiation = var.app_s3_multipart_abort_days
    }
  }

  # Tier current objects into Intelligent-Tiering (#310, Oct 2026) across ALL
  # app buckets (the for_each) — llm-traces / data-sources /
  # webhook-requests are the heavy writers, but every app bucket is
  # write-once-ish after its first month. IT has NO retrieval fee and NO
  # per-object monitoring fee — untouched objects drop to infrequent-access
  # pricing automatically; objects still read monthly stay Standard-priced.
  # Zero app change, zero access-pattern risk.
  rule {
    id     = "tier-current-versions-intelligent-tiering"
    status = "Enabled"

    filter {}

    transition {
      days          = var.app_s3_intelligent_tiering_days
      storage_class = "INTELLIGENT_TIERING"
    }
  }

  depends_on = [aws_s3_bucket_versioning.app]
}

# TLS-only: refuse any non-https request. Principal "*" + explicit Deny —
# this is the standard secure-transport pattern and does not grant anything.
resource "aws_s3_bucket_policy" "app" {
  for_each = local.app_buckets

  bucket = aws_s3_bucket.app[each.key].id

  policy = jsonencode({
    Version = "2012-10-17"
    # C7 (#50): the uploads bucket additionally grants read access to the
    # CloudFront distribution (OAC - cloudfront.tf). Scoped to THIS
    # distribution via aws:SourceArn, which is why it coexists with
    # public-access-block: it is a service-principal grant, not a public
    # one. No other bucket gets it.
    #
    # GRAPH EDGE: Terraform counts references in UNTAKEN conditional
    # branches, so EVERY aws_s3_bucket_policy.app instance depends on the
    # distribution -> assets cert -> validation -> the Hostinger DNS row:
    # targeted applies touching any policy instance drag that chain in,
    # destroys order the distribution after all policies, and - until the
    # validation CNAME lands - policy-touching applies block ~10m then
    # fail. Inherent to keeping ONE policy resource per bucket (a second
    # aws_s3_bucket_policy on the same bucket would ping-pong-overwrite
    # every apply).
    Statement = concat(
      [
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
      ],
      each.key == "uploads" ? [
        {
          Sid       = "AllowCloudFrontServicePrincipalRead"
          Effect    = "Allow"
          Principal = { Service = "cloudfront.amazonaws.com" }
          Action    = "s3:GetObject"
          # PUBLIC objects only: the uploads bucket also holds PRIVATE
          # originals (files/w/<ws>/<file>/{original,processed}) next to the
          # deliberately-public .../public object - a bare arn/* grant would
          # serve the privates to anyone holding the key. IAM's * crosses /
          # in resource ARNs, so this covers the exact public key shape.
          Resource = "${aws_s3_bucket.app[each.key].arn}/files/w/*/public"
          Condition = {
            StringEquals = {
              "AWS:SourceArn" = aws_cloudfront_distribution.assets.arn
            }
          }
        },
      ] : []
    )
  })

  depends_on = [aws_s3_bucket_public_access_block.app]
}

# Task-role access policy, scoped to the 9 (TICKET-C6). The role itself lands
# in D2 — attach this policy then; created now so the scoping is reviewed with
# the buckets. Full object CRUD + versioning ops on the 8 app buckets (the
# storage backend uses versioned put/delete/list). EGRESS-POLICY (widened at
# E6, #26): front WRITES the policy objects (egress_policy.ts
# writeWorkspacePolicy/writeOwnerPolicy/addOwnerPolicyDomain/delete*) and the
# Rust egress-proxy reads them - so the statement grants front the same
# versioned put/delete set the CRUD list carries, scoped to this one bucket.
# (The original read-only grant contradicted the write path and every policy
# write would have AccessDenied; the bucket stayed empty, consistent.)
# KMS actions on the foundation key are required for SSE-KMS objects (every
# PutObject needs kms:GenerateDataKey - the E1 battery lesson); the key is
# shared (same posture as every other foundation consumer).
resource "aws_iam_policy" "front_task_s3" {
  # NOTE (E6, #26): this `description` is immutable on an existing managed
  # policy (ForceNew) — editing it REPLACES the live policy and its
  # attachment, a needless transient on the production front role. So the
  # description below still says "read-only on egress-policy" from C6 while
  # the DOCUMENT above grants the EgressPolicyAccess write set; the comment
  # block above this resource is the accurate statement. The stale string
  # corrects itself whenever a replacement happens for a real reason.
  name        = "${local.name_prefix}-front-task-s3"
  description = "front task role access to the 9 C6 app buckets (read-only on egress-policy) + foundation CMK for SSE-KMS."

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
          [for k in local.front_crud_bucket_keys : aws_s3_bucket.app[k].arn],
          [for k in local.front_crud_bucket_keys : "${aws_s3_bucket.app[k].arn}/*"],
        )
      },
      {
        # E6 (#26) widened EgressPolicyReadOnly -> EgressPolicyAccess: front
        # is the policy WRITER (egress_policy.ts) and the Rust egress-proxy
        # is the reader - mirror the CRUD list's versioned put/delete set,
        # scoped to this one bucket. The proxy's OWN read grant lives on its
        # task role (egress.tf); it is deliberately NOT this policy.
        Sid    = "EgressPolicyAccess"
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
        Resource = [
          aws_s3_bucket.app["egress-policy"].arn,
          "${aws_s3_bucket.app["egress-policy"].arn}/*",
        ]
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

# ---------------------------------------------------------------------------
# D0 (issue #53) — the 2 CONNECTORS buckets + scoped task IAM.
#
# The connectors storage facade (connectors/src/lib/file_storage.ts,
# STORAGE_BACKEND switch) needs exactly two buckets:
#   tmp-sync              — UDAY_TMP_SYNC_BUCKET_NAME: github repo code sync
#                           (files + validated index files + directory
#                           placeholders) and the microsoft delta-sync JSON
#                           files (streamed write/read).
#   webhook-router-config — GCP_WEBHOOK_ROUTER_CONFIG_BUCKET: one
#                           optimistically-locked JSON config (generation/
#                           ETag preconditions; a versioned bucket also
#                           preserves superseded configs for recovery).
# Same hardening recipe as the 9 app buckets above (versioning, SSE-KMS with
# bucket keys, PAB, TLS-deny, noncurrent-version lifecycle + multipart
# abort). Versioning is required for ETag-If-Match parity and keeps the
# webhook config's superseded versions recoverable within the lifecycle
# bound. The connectors task role lands in D2 — the scoped policy is created
# here so the scoping is reviewed with the buckets (mirrors front_task_s3).
# ---------------------------------------------------------------------------

resource "aws_s3_bucket" "connectors" {
  for_each = local.connectors_buckets

  bucket = "${local.name_prefix}-connectors-${each.key}-${data.aws_caller_identity.current.account_id}"

  tags = merge(local.common_tags, {
    Name  = "${local.name_prefix}-connectors-${each.key}"
    Phase = "D"
  })

  # prevent_destroy: same rationale as the app buckets — webhook-router-config
  # holds routing state whose loss breaks webhook delivery; tmp-sync is
  # regenerateable but the guard keeps a rename from silently destroying it.
  lifecycle {
    prevent_destroy = true
  }
}

resource "aws_s3_bucket_public_access_block" "connectors" {
  for_each = local.connectors_buckets

  bucket = aws_s3_bucket.connectors[each.key].id

  block_public_acls       = true
  block_public_policy     = true
  ignore_public_acls      = true
  restrict_public_buckets = true
}

resource "aws_s3_bucket_versioning" "connectors" {
  for_each = local.connectors_buckets

  bucket = aws_s3_bucket.connectors[each.key].id

  versioning_configuration {
    status = "Enabled"
  }
}

resource "aws_s3_bucket_server_side_encryption_configuration" "connectors" {
  for_each = local.connectors_buckets

  bucket = aws_s3_bucket.connectors[each.key].id

  rule {
    apply_server_side_encryption_by_default {
      sse_algorithm     = "aws:kms"
      kms_master_key_id = aws_kms_key.foundation.arn
    }

    bucket_key_enabled = true
  }
}

resource "aws_s3_bucket_lifecycle_configuration" "connectors" {
  for_each = local.connectors_buckets

  bucket = aws_s3_bucket.connectors[each.key].id

  rule {
    id     = "expire-noncurrent-versions"
    status = "Enabled"

    filter {}

    noncurrent_version_expiration {
      noncurrent_days = var.app_s3_noncurrent_version_retention_days
    }

    abort_incomplete_multipart_upload {
      days_after_initiation = var.app_s3_multipart_abort_days
    }
  }

  depends_on = [aws_s3_bucket_versioning.connectors]
}

resource "aws_s3_bucket_policy" "connectors" {
  for_each = local.connectors_buckets

  bucket = aws_s3_bucket.connectors[each.key].id

  policy = jsonencode({
    Version = "2012-10-17"
    Statement = [
      {
        Sid       = "DenyInsecureTransport"
        Effect    = "Deny"
        Principal = "*"
        Action    = "s3:*"
        Resource = [
          aws_s3_bucket.connectors[each.key].arn,
          "${aws_s3_bucket.connectors[each.key].arn}/*",
        ]
        Condition = {
          Bool = {
            "aws:SecureTransport" = "false"
          }
        }
      },
    ]
  })

  depends_on = [aws_s3_bucket_public_access_block.connectors]
}

# Connectors task-role access policy, scoped to EXACTLY the two connectors
# buckets (TICKET-D0 "neutral backend + scoped IAM"). The actions are the
# ones the connectors facade actually issues: plain object CRUD + listing,
# plus s3:AbortMultipartUpload for lib-storage's Upload.abort() teardown
# (leavePartsOnError=false aborts on destroy). Unlike front's policy there
# are NO versioned-object actions — the connectors facade never issues
# version-specific commands (generation semantics map onto plain
# If-Match/If-NoneMatch puts). KMS decrypt/generate-data-key covers the
# foundation CMK for SSE-KMS. The role itself lands in D2 — attach this
# policy then, mirroring aws_iam_policy.front_task_s3.
resource "aws_iam_policy" "connectors_task_s3" {
  name        = "${local.name_prefix}-connectors-task-s3"
  description = "connectors task role access to the 2 D0 buckets (object CRUD + multipart abort) + foundation CMK for SSE-KMS."

  policy = jsonencode({
    Version = "2012-10-17"
    Statement = [
      {
        Sid    = "ConnectorsBucketsObjectAccess"
        Effect = "Allow"
        Action = [
          "s3:GetObject",
          "s3:PutObject",
          "s3:DeleteObject",
          "s3:AbortMultipartUpload",
          "s3:ListBucket",
          "s3:GetBucketLocation",
        ]
        Resource = concat(
          [for b in aws_s3_bucket.connectors : b.arn],
          [for b in aws_s3_bucket.connectors : "${b.arn}/*"],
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
    Phase = "D"
  })
}

# #88: the CORE task role's S3 access - the 3 object-storage buckets the
# Rust storage port reads/writes (tables CSV, table-updates replay files,
# data-source document blobs). Scoped like connectors_task_s3.
resource "aws_iam_policy" "core_task_s3" {
  name        = "${local.name_prefix}-core-task-s3"
  description = "core task role access to the 3 object-storage buckets (tables, table updates, data sources) + foundation CMK for SSE-KMS."

  policy = jsonencode({
    Version = "2012-10-17"
    Statement = [
      {
        Sid    = "CoreBucketsObjectAccess"
        Effect = "Allow"
        Action = [
          "s3:GetObject",
          "s3:PutObject",
          "s3:DeleteObject",
          "s3:AbortMultipartUpload",
          "s3:ListBucket",
          "s3:GetBucketLocation",
        ]
        Resource = concat(
          [
            for k in ["tables", "table-updates", "data-sources"] :
            aws_s3_bucket.app[k].arn
          ],
          [
            for k in ["tables", "table-updates", "data-sources"] :
            "${aws_s3_bucket.app[k].arn}/*"
          ],
        )
      },
      {
        # User-uploaded file originals that CORE reads back for table
        # validation/upsert (tableValidateCSVContent / upsertTable) live in
        # TWO places: conversation uploads in the (private-)uploads buckets
        # (#181: their absence failed every conversation CSV/XLSX at core's
        # s3:GetObject) and folder/tables CSV uploads in the upsert-queue
        # bucket (files/w/<wId>/fil_.../original — front's upsert-queue file
        # storage is the by-design store for those). On GCS core's service
        # account read project-wide; the S3 port scopes buckets per service,
        # so each read grant must be explicit.
        # Read-only: core never writes user uploads (front owns the writes).
        Sid    = "UploadBucketsReadOnly"
        Effect = "Allow"
        Action = ["s3:GetObject"]
        Resource = [
          for k in ["uploads", "private-uploads", "upsert-queue"] :
          "${aws_s3_bucket.app[k].arn}/*"
        ]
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
    Name  = "${local.name_prefix}-core-task-s3"
    Phase = "D"
  })
}
