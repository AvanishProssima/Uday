terraform {
  # Pin Terraform core across all operator machines so plan/apply output is
  # reproducible. Bump deliberately, with a `terraform fmt && validate` gate.
  # Floor is 1.10.0: the S3 backend's native locking (use_lockfile, below)
  # does not exist before it — older cores fail loudly on the backend block
  # instead of silently planning unlocked.
  required_version = ">= 1.10.0, < 2.0.0"

  # The S3 backend is created out-of-band first (see README.md "Bootstrap");
  # it cannot manage itself. State locking is S3-NATIVE: Terraform writes
  # conditionally-compliant lock objects into the same bucket (no extra
  # infrastructure, no lock-table IAM). This replaced the deprecated
  # `dynamodb_table` parameter (2026-08-18, PR refs #2) — the orphaned
  # prossima-aws-tfstate-lock table is safe to delete once no pre-1.10
  # client can reach this state (PAY_PER_REQUEST ≈ $0/mo, no urgency).
  backend "s3" {
    region       = "ap-southeast-2"
    bucket       = "prossima-aws-tfstate"
    key          = "terraform.tfstate"
    use_lockfile = true
    encrypt      = true
  }

  required_providers {
    aws = {
      source = "hashicorp/aws"
      # 6.x is the current line; pin the minor to avoid surprise provider
      # behaviour changes between `plan` runs.
      version = "~> 6.0"
    }
    tls = {
      source = "hashicorp/tls"
      # C4: the Qdrant cluster's internal CA + per-node server certificates
      # (service TLS + peer TLS + internal auth — the "TLS everywhere" epic
      # gate). Private keys/certs are Terraform-generated and land in state
      # (same disclosure class as the qdrant API key; see qdrant.tf header).
      version = "~> 4.0"
    }
    archive = {
      source = "hashicorp/archive"
      # C5: zips the rotation-redeploy Lambda for aws_lambda_function (see
      # temporal.tf section 7). Build-time only — no credentials, no state.
      version = "~> 2.6"
    }
  }
}

provider "aws" {
  region = var.region

  # Tag every resource with these by default. Individual resources may override
  # or extend `tags`. The tag key names follow the AWS cost-allocation
  # convention used in Phase F (Environment/Service/Owner).
  default_tags {
    tags = {
      Project     = var.project
      Environment = var.environment
      ManagedBy   = "terraform"
      Repo        = "uday"
    }
  }
}

# CloudFront custom-domain certificates exist ONLY in us-east-1 (AWS
# requirement, regardless of where the distribution's origins live) — C7's
# assets.prossimatech.com cert rides this alias. Everything else stays in
# var.region.
provider "aws" {
  alias  = "us_east_1"
  region = "us-east-1"

  default_tags {
    tags = {
      Project     = var.project
      Environment = var.environment
      ManagedBy   = "terraform"
      Repo        = "uday"
    }
  }
}
