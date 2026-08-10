# All inputs for the foundation. Defaults are the production v1 values;
# override per-env via terraform.tfvars or -var flags.

variable "project" {
  type        = string
  description = "Short project slug used as a name prefix for every resource."
  default     = "prossima"
}

variable "environment" {
  type        = string
  description = "Environment name (prod, staging, ...). Single-region prod for v1."
  default     = "prod"
}

variable "region" {
  type        = string
  description = "AWS region. ap-southeast-2 is the locked decision for v1 (see plan §Decisions)."
  default     = "ap-southeast-2"
}

variable "vpc_cidr" {
  type        = string
  description = "VPC CIDR. /16 leaves room for 3 AZs of pub/private subnets."
  default     = "10.42.0.0/16"
  validation {
    condition     = can(cidrhost(var.vpc_cidr, 0))
    error_message = "vpc_cidr must be a valid IPv4 CIDR (e.g. 10.42.0.0/16)."
  }
}

variable "az_count" {
  type        = number
  description = "Number of AZs to use. 3 gives Multi-AZ RDS/ElastiCache spread (Phase C)."
  default     = 3
  validation {
    condition     = contains([2, 3, 4], var.az_count)
    error_message = "az_count must be 2, 3, or 4."
  }
}

variable "enable_nat_gateway" {
  type        = bool
  description = <<EOF
Whether to provision NAT Gateways (one per AZ). Set false for `terraform plan`
in a scratch account where egress cost is unwanted; the private subnets then
rely on VPC endpoints only. Production v1 = true.
EOF
  default     = true
}

variable "allowed_admin_cidr_blocks" {
  type        = list(string)
  description = "CIDR blocks allowed to reach any admin-facing SG (currently none are public; reserved for bastion/debug)."
  default     = []
}

variable "cloudtrail_s3_retention_days" {
  type        = number
  description = "CloudTrail S3 lifecycle retention in days (applied to both current and noncurrent object versions)."
  default     = 365
}

# ---------------------------------------------------------------------------
# AWS Organizations inputs (organization trail — B1)
# ---------------------------------------------------------------------------
# These are required (no default) so a plan cannot silently run against the
# wrong Org. The CloudTrail is an organization trail owned by the management
# account; Terraform MUST run in that account (or a CloudTrail delegated-admin
# account) or the apply will fail.

variable "organization_id" {
  type        = string
  description = <<EOF
AWS Organizations organization ID (e.g. o-xxxxxxxxxx). Required because the
CloudTrail is an organization trail: the bucket policy scopes PutObject by the
org-id prefix (.../AWSLogs/<org-id>/*) and by aws:SourceOrgID. Find it with
`aws organizations describe-organization --query Organization.Id`.
EOF
  validation {
    condition     = can(regex("^o-[a-z0-9]{4,32}$", var.organization_id))
    error_message = "organization_id must look like 'o-xxxxxxxxxx' (the AWS Organizations org ID)."
  }
}

variable "organization_management_account_id" {
  type        = string
  description = <<EOF
12-digit ID of the AWS Organizations management (or CloudTrail delegated-admin)
account that owns the organization trail. The bucket policy scopes delivery by
aws:SourceAccount = this ID. Terraform must run in this account.
EOF
  validation {
    condition     = can(regex("^[0-9]{12}$", var.organization_management_account_id))
    error_message = "organization_management_account_id must be a 12-digit AWS account ID."
  }
}

# ---------------------------------------------------------------------------
# GitHub OIDC inputs (build role — B3)
# ---------------------------------------------------------------------------
# github_owner_id / github_repo_id are required (no default) so a plan cannot
# silently trust the wrong repo; the OIDC subject uses the immutable-ID format
# (repo:<owner_id>@<repo_id>:ref:...). Find with:
#   gh api repos/prossima-ai/Beta-App-ProssimaAI --jq '{owner:.owner.id, repo:.id}'

variable "github_repo" {
  type        = string
  description = "GitHub repo in owner/name form allowed to assume the build OIDC role (B3/B4). Used for the job_workflow_ref claim path (names, not IDs)."
  default     = "prossima-ai/Beta-App-ProssimaAI"
}

variable "github_owner_id" {
  type        = string
  description = "Numeric, immutable GitHub org/user ID (used in the OIDC subject claim). Find via: gh api repos/prossima-ai/Beta-App-ProssimaAI --jq .owner.id"
}

variable "github_repo_id" {
  type        = string
  description = "Numeric, immutable GitHub repo ID (used in the OIDC subject claim). Find via: gh api repos/prossima-ai/Beta-App-ProssimaAI --jq .id"
}
