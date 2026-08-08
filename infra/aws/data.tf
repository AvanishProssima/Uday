# Resolve the concrete AZ names for the region at plan time. We cap usage at
# var.az_count but fetch the full list so the slice never overruns.
data "aws_availability_zones" "available" {
  state = "available"

  filter {
    name   = "region-name"
    values = [var.region]
  }
}

data "aws_caller_identity" "current" {}

data "aws_region" "current" {}

locals {
  # Concretise the AZ list to var.az_count (validated 2–4).
  az_names = slice(data.aws_availability_zones.available.names, 0, var.az_count)
}
