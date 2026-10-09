# Account-level baseline: password policy + AWS Config (compliance recording).
#
# Root MFA: there is no first-class Terraform resource to *enforce* MFA on the
# root account (it must be enabled on the root credentials directly, which are
# not accessible to the provider). The check is operator-run; see README and
# the runbook. Config's `iam-root-mfa-enabled` managed rule surfaces a
# violation instead, which is the best Terraform-native signal.

resource "aws_iam_account_password_policy" "main" {
  minimum_password_length        = 14
  require_lowercase_characters   = true
  require_uppercase_characters   = true
  require_numbers                = true
  require_symbols                = true
  allow_users_to_change_password = true
  max_password_age               = 90
  password_reuse_prevention      = 24
}

# ---------------------------------------------------------------------------
# AWS Config — records configuration changes and powers Security Hub (Phase F).
# Uses the foundation CMK + a dedicated S3 bucket + a config aggregator at the
# account root.
# ---------------------------------------------------------------------------

resource "aws_config_configuration_recorder" "main" {
  name     = "${local.name_prefix}-recorder"
  role_arn = aws_iam_role.config.arn

  # Scoped to an explicit resource-type list (#276, Oct 2026): ALL_SUPPORTED
  # recorded EVERY type continuously, so every deploy's task-def
  # registrations + ENI churn minted billable config items ($9.2/day peaks
  # measured Aug 2026). The list keeps the security-relevant surface
  # (everything the two managed rules evaluate + the prod data stores).
  # Anything NOT listed is no longer recorded — most notably the deploy
  # churn pair AWS::ECS::TaskDefinition and AWS::EC2::NetworkInterface
  # (deliberate), but also every type outside the list (log groups, SSM,
  # Events rules, EIPs, ...). Grow the list deliberately, never shrink it
  # without checking the managed rules' inputs.
  recording_group {
    all_supported                 = false
    include_global_resource_types = false

    resource_types = [
      "AWS::EC2::Instance",
      "AWS::EC2::Volume",
      "AWS::EC2::SecurityGroup",
      "AWS::EC2::VPC",
      "AWS::EC2::Subnet",
      "AWS::EC2::RouteTable",
      "AWS::EC2::NetworkAcl",
      "AWS::EC2::NatGateway",
      "AWS::EC2::InternetGateway",
      "AWS::EC2::VPCEndpoint",
      "AWS::ECS::Cluster",
      "AWS::ECS::Service",
      "AWS::RDS::DBInstance",
      "AWS::RDS::DBSubnetGroup",
      "AWS::RDS::DBParameterGroup",
      "AWS::ElastiCache::CacheCluster",
      "AWS::ElastiCache::ReplicationGroup",
      "AWS::OpenSearch::Domain",
      "AWS::S3::Bucket",
      "AWS::IAM::Role",
      "AWS::IAM::User",
      "AWS::IAM::Policy",
      "AWS::IAM::Group",
      "AWS::KMS::Key",
      "AWS::Lambda::Function",
      "AWS::CloudWatch::Alarm",
      "AWS::ECR::Repository",
      "AWS::SecretsManager::Secret",
      "AWS::SNS::Topic",
      "AWS::CloudTrail::Trail",
      "AWS::ElasticLoadBalancingV2::LoadBalancer",
      "AWS::ElasticLoadBalancingV2::TargetGroup",
    ]
  }
}

resource "aws_config_configuration_recorder_status" "main" {
  name       = aws_config_configuration_recorder.main.name
  is_enabled = true
  depends_on = [aws_config_delivery_channel.main]
}

resource "aws_config_delivery_channel" "main" {
  name           = "${local.name_prefix}-delivery"
  s3_bucket_name = aws_s3_bucket.config.id
  s3_key_prefix  = "config"

  depends_on = [aws_config_configuration_recorder.main]
}

resource "aws_s3_bucket" "config" {
  bucket = "${local.name_prefix}-config-${data.aws_caller_identity.current.account_id}"

  tags = merge(local.common_tags, {
    Name = "${local.name_prefix}-config"
  })
}

resource "aws_s3_bucket_public_access_block" "config" {
  bucket = aws_s3_bucket.config.id

  block_public_acls       = true
  block_public_policy     = true
  ignore_public_acls      = true
  restrict_public_buckets = true
}

resource "aws_s3_bucket_server_side_encryption_configuration" "config" {
  bucket = aws_s3_bucket.config.id

  rule {
    apply_server_side_encryption_by_default {
      sse_algorithm     = "aws:kms"
      kms_master_key_id = aws_kms_key.foundation.arn
    }
  }
}

# IAM role Config assumes. Scoped to only the Config-managed actions.
resource "aws_iam_role" "config" {
  name = "${local.name_prefix}-config"

  assume_role_policy = jsonencode({
    Version = "2012-10-17"
    Statement = [{
      Effect    = "Allow"
      Principal = { Service = "config.amazonaws.com" }
      Action    = "sts:AssumeRole"
    }]
  })
}

resource "aws_iam_role_policy_attachment" "config" {
  role = aws_iam_role.config.name
  # Correct managed-policy ARN (verified against AWS managed policies for AWS
  # Config). The previous `AWSConfigRole` form does not resolve.
  policy_arn = "arn:aws:iam::aws:policy/service-role/AWS_ConfigRole"
}

# Inline delivery policy on the Config role: least-privilege S3 write into the
# Config bucket (PutObject scoped to the account's AWSLogs prefix) + KMS
# GenerateDataKey/Decrypt on the foundation CMK so SSE-KMS objects can be
# written. The AWS_ConfigRole managed policy alone grants neither.
resource "aws_iam_role_policy" "config_delivery" {
  name = "${local.name_prefix}-config-delivery"
  role = aws_iam_role.config.id

  policy = jsonencode({
    Version = "2012-10-17"
    Statement = [
      {
        Sid    = "ConfigBucketReadAndWrite"
        Effect = "Allow"
        Action = [
          "s3:GetBucketAcl",
          "s3:ListBucket",
        ]
        Resource = aws_s3_bucket.config.arn
      },
      {
        Sid    = "ConfigBucketObjectWrite"
        Effect = "Allow"
        Action = [
          "s3:PutObject",
        ]
        # PutObject scoped to this account's AWSLogs prefix under the config
        # key prefix (config/), matching the delivery_channel s3_key_prefix.
        Resource = "${aws_s3_bucket.config.arn}/config/AWSLogs/${data.aws_caller_identity.current.account_id}/*"
      },
      {
        Sid    = "ConfigKmsDataKey"
        Effect = "Allow"
        Action = [
          "kms:GenerateDataKey*",
          "kms:Decrypt",
        ]
        Resource = aws_kms_key.foundation.arn
      },
    ]
  })
}

# Bucket policy so the Config service principal can deliver into the bucket.
# Required: without it the delivery channel creates but Config cannot write
# objects. Scoped by aws:SourceAccount (the recommended least-privilege
# condition) to prevent the confused-deputy pattern.
resource "aws_s3_bucket_policy" "config" {
  bucket = aws_s3_bucket.config.id

  policy = jsonencode({
    Version = "2012-10-17"
    Statement = [
      {
        Sid       = "AWSConfigBucketDelivery"
        Effect    = "Allow"
        Principal = { Service = "config.amazonaws.com" }
        Action = [
          "s3:GetBucketAcl",
          "s3:PutObject",
        ]
        Resource = [
          aws_s3_bucket.config.arn,
          "${aws_s3_bucket.config.arn}/config/AWSLogs/${data.aws_caller_identity.current.account_id}/*",
        ]
        Condition = {
          StringEquals = {
            "aws:SourceAccount" = data.aws_caller_identity.current.account_id
          }
        }
      },
    ]
  })

  # Ensure the public-access block (which enables `restrict_public_buckets`)
  # is in place before the policy, otherwise AWS rejects the policy apply.
  depends_on = [aws_s3_bucket_public_access_block.config]
}

# Managed rule: root MFA must be enabled. This is the closest Terraform-native
# enforcement to "root MFA required" — it flags non-compliance in Config /
# Security Hub (Phase F) rather than blocking the API call.
resource "aws_config_config_rule" "root_mfa" {
  name = "${local.name_prefix}-root-mfa-enabled"

  source {
    owner = "AWS"
    # Verified identifier per AWS Config managed-rules docs (root-account-mfa-enabled).
    # The old `IAM_ROOT_MFA_ENABLED` value is not a valid sourceIdentifier and the
    # apply rejects it with InvalidParameterValueException.
    source_identifier = "ROOT_ACCOUNT_MFA_ENABLED"
  }

  depends_on = [aws_config_configuration_recorder.main]
}

# Managed rule: no hard-coded creds in user policies (least-priv hygiene).
resource "aws_config_config_rule" "no_policies_with_full_access" {
  name = "${local.name_prefix}-iam-no-full-access"

  source {
    owner             = "AWS"
    source_identifier = "IAM_POLICY_NO_STATEMENTS_WITH_FULL_ACCESS"
  }

  depends_on = [aws_config_configuration_recorder.main]
}
