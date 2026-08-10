# ---------------------------------------------------------------------------
# VPC: 3-AZ, public + private subnets, IGW, NAT, VPC endpoints.
#
# Private subnets are where every stateless service task (Phase D) and the
# stateful EC2s (Qdrant, Phase C4) land; they reach AWS APIs and the internet
# (for updates) via VPC endpoints + NAT respectively. The 9 app S3 buckets
# (Phase C6) and ECR images (Phase B3) are all accessed over endpoints so
# private-subnet tasks never need a public IP.
# ---------------------------------------------------------------------------

resource "aws_vpc" "main" {
  cidr_block           = var.vpc_cidr
  enable_dns_support   = true # required for VPC endpoints + Cloud Map (Phase D5)
  enable_dns_hostnames = true # required for ALB + private DNS

  tags = merge(local.common_tags, {
    Name = "${local.name_prefix}-vpc"
  })
}

# ---- Public subnets (ALB lives here — Phase D1) ---------------------------
resource "aws_subnet" "public" {
  count = var.az_count

  vpc_id                  = aws_vpc.main.id
  cidr_block              = local.public_subnet_cidrs[count.index]
  availability_zone       = local.az_names[count.index]
  map_public_ip_on_launch = true # ALB-facing only; tasks are private

  tags = merge(local.common_tags, {
    Name = "${local.name_prefix}-public-${local.az_names[count.index]}"
    # The ALB controller / EKS-style tools key off this tag; harmless for ECS.
    "kubernetes.io/role/elb" = "1"
  })
}

# ---- Private subnets (tasks, RDS, Qdrant live here) -----------------------
resource "aws_subnet" "private" {
  count = var.az_count

  vpc_id            = aws_vpc.main.id
  cidr_block        = local.private_subnet_cidrs[count.index]
  availability_zone = local.az_names[count.index]

  tags = merge(local.common_tags, {
    Name = "${local.name_prefix}-private-${local.az_names[count.index]}"
  })
}

# ---- Internet Gateway for the public subnets ------------------------------
resource "aws_internet_gateway" "main" {
  vpc_id = aws_vpc.main.id

  tags = merge(local.common_tags, {
    Name = "${local.name_prefix}-igw"
  })
}

# ---- Elastic IPs + NAT Gateways (one per AZ for HA egress) ----------------
# Conditionally disabled so a `terraform plan` in a throwaway account does not
# incur ~$32/mo/ gateway. Production v1 leaves enable_nat_gateway = true.
resource "aws_eip" "nat" {
  count  = var.enable_nat_gateway ? var.az_count : 0
  domain = "vpc"

  tags = merge(local.common_tags, {
    Name = "${local.name_prefix}-nat-eip-${local.az_names[count.index]}"
  })
}

resource "aws_nat_gateway" "main" {
  count = var.enable_nat_gateway ? var.az_count : 0

  allocation_id = aws_eip.nat[count.index].id
  subnet_id     = aws_subnet.public[count.index].id

  tags = merge(local.common_tags, {
    Name = "${local.name_prefix}-nat-${local.az_names[count.index]}"
  })

  # Ensure the EIP + IGW exist before the NAT is created.
  depends_on = [aws_internet_gateway.main]
}

# ---- Route tables ---------------------------------------------------------
resource "aws_route_table" "public" {
  vpc_id = aws_vpc.main.id

  route {
    cidr_block = "0.0.0.0/0"
    gateway_id = aws_internet_gateway.main.id
  }

  tags = merge(local.common_tags, {
    Name = "${local.name_prefix}-public-rt"
  })
}

resource "aws_route_table_association" "public" {
  count          = var.az_count
  subnet_id      = aws_subnet.public[count.index].id
  route_table_id = aws_route_table.public.id
}

resource "aws_route_table" "private" {
  count  = var.az_count
  vpc_id = aws_vpc.main.id

  # NAT egress only when NAT is provisioned; otherwise private subnets are
  # endpoint-only (no direct internet path) — intentional for cost-controlled
  # scratch validation.
  dynamic "route" {
    for_each = var.enable_nat_gateway ? [1] : []
    content {
      cidr_block     = "0.0.0.0/0"
      nat_gateway_id = aws_nat_gateway.main[count.index].id
    }
  }

  tags = merge(local.common_tags, {
    Name = "${local.name_prefix}-private-rt-${local.az_names[count.index]}"
  })
}

resource "aws_route_table_association" "private" {
  count          = var.az_count
  subnet_id      = aws_subnet.private[count.index].id
  route_table_id = aws_route_table.private[count.index].id
}

# ---------------------------------------------------------------------------
# VPC endpoints (interface + gateway).
#
# Gateway endpoints (S3, DynamoDB) are free and route via the route table;
# interface endpoints cost ~$7/mo each but keep traffic off the public
# internet. The set here is the minimum for a private-subnet ECS deployment
# to pull ECR images, read secrets, assume roles, and push logs.
# ---------------------------------------------------------------------------

# Reusable SG for interface endpoints: allow HTTPS from inside the VPC only.
resource "aws_security_group" "vpc_endpoints" {
  name        = "${local.name_prefix}-vpc-endpoints"
  description = "Inbound HTTPS from the VPC for interface VPC endpoints."
  vpc_id      = aws_vpc.main.id

  ingress {
    description = "HTTPS from VPC"
    from_port   = 443
    to_port     = 443
    protocol    = "tcp"
    cidr_blocks = [var.vpc_cidr]
  }

  egress {
    description = "All egress"
    from_port   = 0
    to_port     = 0
    protocol    = "-1"
    cidr_blocks = ["0.0.0.0/0"]
  }

  tags = merge(local.common_tags, {
    Name = "${local.name_prefix}-vpc-endpoints-sg"
  })
}

locals {
  # Interface endpoints the private-subnet tasks need to reach privately.
  # Each is DNS-enabled so the AWS SDK default endpoint hostnames resolve
  # inside the VPC.
  interface_endpoints = [
    "ecr.api",
    "ecr.dkr",
    "sts",
    "secretsmanager",
    "logs",
    "monitoring", # CloudWatch metrics/alarms (Phase D7/F)
  ]
}

resource "aws_vpc_endpoint" "interface" {
  for_each = toset(local.interface_endpoints)

  vpc_id              = aws_vpc.main.id
  service_name        = "com.amazonaws.${var.region}.${each.key}"
  vpc_endpoint_type   = "Interface"
  private_dns_enabled = true

  subnet_ids         = aws_subnet.private[*].id
  security_group_ids = [aws_security_group.vpc_endpoints.id]

  tags = merge(local.common_tags, {
    Name = "${local.name_prefix}-vpce-${each.key}"
  })
}

# Gateway endpoints — free, route-table-based.
resource "aws_vpc_endpoint" "s3" {
  vpc_id            = aws_vpc.main.id
  service_name      = "com.amazonaws.${var.region}.s3"
  vpc_endpoint_type = "Gateway"

  route_table_ids = aws_route_table.private[*].id

  tags = merge(local.common_tags, {
    Name = "${local.name_prefix}-vpce-s3"
  })
}

resource "aws_vpc_endpoint" "dynamodb" {
  vpc_id            = aws_vpc.main.id
  service_name      = "com.amazonaws.${var.region}.dynamodb"
  vpc_endpoint_type = "Gateway"

  route_table_ids = aws_route_table.private[*].id

  tags = merge(local.common_tags, {
    Name = "${local.name_prefix}-vpce-dynamodb"
  })
}
