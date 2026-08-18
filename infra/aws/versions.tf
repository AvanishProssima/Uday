terraform {
  # Pin Terraform core across all operator machines so plan/apply output is
  # reproducible. Bump deliberately, with a `terraform fmt && validate` gate.
  required_version = ">= 1.9.0, < 2.0.0"

  # The S3 backend + DynamoDB lock table are created out-of-band first (see
  # README.md "Bootstrap"). They cannot manage themselves.
  backend "s3" {
    region         = "ap-southeast-2"
    bucket         = "prossima-aws-tfstate"
    key            = "terraform.tfstate"
    dynamodb_table = "prossima-aws-tfstate-lock"
    encrypt        = true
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
      Repo        = "dust"
    }
  }
}
