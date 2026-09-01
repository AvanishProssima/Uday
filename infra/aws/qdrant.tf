# ---------------------------------------------------------------------------
# Phase C4 — Qdrant on EC2 (primary + secondary, authenticated).
#
# Replicates the docker-compose.yml Qdrant topology onto dedicated EC2 nodes
# in the B1 private subnets: image qdrant/qdrant:v1.18.3 (pin in tfvars),
# ports 6333 (REST) / 6334 (gRPC) / 6335 (gossip), the secondary joining the
# primary via --bootstrap, storage on dedicated gp3 EBS volumes, and daily
# AWS Backup snapshots.
#
# AUTH IS MANDATORY (not an option): core reads QDRANT_CLUSTER_0_URL AND
# QDRANT_CLUSTER_0_API_KEY (core/src/data_sources/qdrant.rs:82-101) and
# refuses to boot when the API key is absent (core_api.rs:92 -> build() ->
# Err "QDRANT_CLUSTER_0_API_KEY is not set"). The key is therefore provisioned
# AT CREATION via the required sensitive var qdrant_api_key (TF_VAR_, stored
# in the gitignored .env.aws-prod-qdrant.local) and injected through
# user_data -> /etc/qdrant/qdrant.env (0600 root-only) -> docker --env-file.
#
# ⚠ SECRET-IN-STATE DISCLOSURE (same class as the C2 redis auth token): the
# API key AND the TLS private keys (CA + both nodes) are Terraform-generated
# or -injected and land in user_data / tfstate. The state bucket is private
# + encrypted, but treat state read access as key read access. Rotation
# path + D7 (Secrets Manager) move: README C4.
#
# TLS EVERYWHERE (epic #1 gate), from boot: service TLS on REST 6333 + gRPC
# 6334, peer TLS + verified identity on 6335, and internal (p2p) api-key
# verification — see section (0) for the certificate chain. The API key and
# the vectors never cross plaintext.
#
# Key design points:
#   - PINNED PRIVATE IPs (cidrhost ... .100 in private subnets 0/1): a Qdrant
#     Raft cluster stores peer URIs, so an instance replacement that changed
#     the IP could leave the peers stale. user_data_replace_on_change=true
#     (any user_data/key/cert/image change replaces BOTH instances) is safe
#     BECAUSE the IPs are pinned and the data volumes (separate
#     aws_ebs_volume resources) re-attach with their filesystems: the
#     cluster re-forms from disk at the same addresses. Instances carry NO
#     Terraform prevent_destroy (only disable_api_termination via the var),
#     so that replacement path is actually executable — README "Staged
#     rollout" applies one node at a time; the volumes keep prevent_destroy.
#   - STANDARD AL2023 AMI (not *minimal* — minimal has no amazon-ssm-agent,
#     AGENTS.md C1 gotcha 2), arm64 variant to match the t4g house pattern
#     (qdrant/qdrant:v1.18.3 ships linux/arm64 — manifest verified live
#     2026-08-16). The SSM agent on the nodes gives runbook-F4 operator
#     access (aws ssm start-session) with no SSH keys.
#   - host networking for the container (not docker-bridge + -p): on a
#     dedicated one-container node the advertised gossip URI is then the host
#     IP with no DNAT in the path; the SG (not docker) gates every port.
#   - /qdrant/storage: XFS, mounted by LABEL (nofail), identified by the
#     EXACT EBS volume ID via its NVMe serial (volume ID with the hyphen
#     dropped — AWS-documented) so a re-attached volume (post replacement)
#     is recognised by identity, never re-formatted, and a missing
#     attachment leaves Qdrant INACTIVE (fail-closed gate in the template +
#     RequiresMountsFor/ExecStartPre guards in the unit).
#
# D2 hand-off: QDRANT_CLUSTER_0_URL = https://<primary private ip>:6334 (the
# qdrant_grpc_url output) + QDRANT_CLUSTER_0_API_KEY as an ECS task secret.
# qdrant-client 1.18 (core) builds a TLS channel from an https:// URL but
# trusts ONLY the OS certificate store — there is no CA-pinning API (checked
# in the vendored crate source; unchanged in 1.19). D2 therefore bakes the
# qdrant_ca_cert output into the core task image (or mounts it into the OS
# store) — until then core must NOT point at the cluster (it is D2-gated
# anyway). The SG ingress sources are var.vpc_cidr for 6333/6334 — D2
# replaces them with the ECS task SG while RETAINING the peer self-rules
# (comments at the ingress rules).
# ---------------------------------------------------------------------------

# STANDARD AL2023 kernel-default AMI, arm64 build (t4g instances). The
# al2023-ami-kernel-default-arm64 SSM parameter is maintained by AWS and
# rolls with security updates; user_data is idempotent so an AMI bump is a
# normal instance replacement (data volumes re-attach, IPs are pinned).
data "aws_ssm_parameter" "al2023_arm64" {
  name = "/aws/service/ami-amazon-linux-latest/al2023-ami-kernel-default-arm64"
}

locals {
  # Stable private IPs for the two nodes (see header: Raft peer URIs must
  # survive instance replacement). Host offset 100 of each node's private
  # subnet — HIGH on purpose: AWS assigns the interface-VPC-endpoint ENIs
  # (vpc.tf, 6 of them across these subnets) from the LOW end of the subnet,
  # so a low offset risks an apply-time collision. Derived from the subnet
  # CIDRs, not hardcoded, so a vpc_cidr change flows through. Terraform
  # fails loudly at apply time if the address were somehow taken.
  qdrant_private_ips = {
    primary   = cidrhost(local.private_subnet_cidrs[0], 100)
    secondary = cidrhost(local.private_subnet_cidrs[1], 100)
  }

  # THE app-facing endpoint (see the qdrant_grpc_url output): built once so
  # outputs and D2 consumers cannot drift apart. https:// — service TLS is
  # ALWAYS on (epic #1 "TLS everywhere" gate); qdrant-client 1.18 builds a
  # TLS channel from an https:// URL using the OS trust store (D2 bakes the
  # qdrant_ca_cert output into the core image; the smoke runbook installs it
  # into the operator host's store).
  qdrant_grpc_url = "https://${local.qdrant_private_ips.primary}:6334"
}

# ---------------------------------------------------------------------------
# (0) TLS material — one internal CA + one server certificate per node.
#
# The epic #1 GO/NO-GO gate leads with "TLS everywhere": the Qdrant API key
# and the vectors must never cross plaintext. Qdrant v1.18.3 enables, via env
# (QDRANT__SERVICE__ENABLE_TLS, QDRANT__CLUSTER__P2P__ENABLE_TLS,
# QDRANT__SERVICE__ENFORCE_INTERNAL_AUTH + the QDRANT__TLS__{CERT,KEY,CA_CERT}
# files): TLS on REST 6333 + gRPC 6334, TLS + verified identity on the peer
# 6335 channel, and api-key verification on internal (p2p) requests. All
# three are set in the bootstrap template — from boot, not deferred.
#
# Certificates: ECDSA P-256. The CA (10y) signs each node's server cert
# (2y, SAN = the node's PINNED private IP — clients connect by that IP, so
# hostname verification needs it in the SAN). Rotation = change the validity
# inputs (or force regeneration) and run the README "Staged rollout".
#
# DISCLOSURE (extends the header's secret-in-state note): the CA private
# key and both node private keys are Terraform-generated and live in the
# tfstate alongside the API key — same exposure class, same mitigation
# (private+encrypted state bucket; D7 Secrets-Manager migration).
# ---------------------------------------------------------------------------

resource "tls_private_key" "qdrant_ca" {
  algorithm   = "ECDSA"
  ecdsa_curve = "P256"
}

resource "tls_self_signed_cert" "qdrant_ca" {
  private_key_pem = tls_private_key.qdrant_ca.private_key_pem

  subject {
    common_name  = "${local.name_prefix}-qdrant-ca"
    organization = var.project
  }

  validity_period_hours = 87600 # 10 years

  # X.509 BasicConstraints CA:TRUE. In the tls provider, allowed_uses (Key
  # Usage / EKU) and the CA basic constraint are SEPARATE — cert_signing
  # alone does NOT make an issuer a CA, and tls_locally_signed_cert warns
  # that leaves issued from a non-CA certificate can fail validation.
  # max_path_length = 0: this CA signs leaves only, never intermediate CAs.
  # (Verified against the locked provider schema: is_ca_certificate exists
  # on both cert resources; default false.)
  is_ca_certificate = true
  max_path_length   = 0

  allowed_uses = [
    "cert_signing",
    "crl_signing",
  ]
}

resource "tls_private_key" "qdrant_node" {
  for_each = toset(["primary", "secondary"])

  algorithm   = "ECDSA"
  ecdsa_curve = "P256"
}

resource "tls_cert_request" "qdrant_node" {
  for_each = toset(["primary", "secondary"])

  private_key_pem = tls_private_key.qdrant_node[each.key].private_key_pem

  subject {
    common_name  = "${local.name_prefix}-qdrant-${each.key}"
    organization = var.project
  }

  # Clients (core via QDRANT_CLUSTER_0_URL, the other peer, the smoke) all
  # dial the PINNED private IP — it must be in the SAN for verification.
  # 127.0.0.1 is ALSO included (benign loopback SAN) so the operator-host
  # DoD smoke can verify TLS through SSM port-forwards, which bind 127.0.0.1.
  # (tls_locally_signed_cert signs the CSR verbatim: SANs are requested HERE.)
  ip_addresses = [
    each.key == "primary" ? local.qdrant_private_ips.primary : local.qdrant_private_ips.secondary,
    "127.0.0.1",
  ]
}

resource "tls_locally_signed_cert" "qdrant_node" {
  for_each = toset(["primary", "secondary"])

  cert_request_pem   = tls_cert_request.qdrant_node[each.key].cert_request_pem
  ca_cert_pem        = tls_self_signed_cert.qdrant_ca.cert_pem
  ca_private_key_pem = tls_private_key.qdrant_ca.private_key_pem

  validity_period_hours = 17520 # 2 years

  # PEER mTLS: on the p2p channel every node presents its certificate as a
  # CLIENT certificate too (mutual TLS), verified by the peer against
  # tls.ca_cert — a server_auth-only leaf is rejected for the client role.
  # Dual EKU + digital_signature/key_encipherment mirrors Qdrant's own
  # cluster-test profile (v1.18.3 tests/e2e_tests/tls_cluster/cert.cfg:
  # extendedKeyUsage = clientAuth, serverAuth; keyUsage =
  # digitalSignature, keyEncipherment). NOTE: the tls provider has a
  # single allowed_uses list mixing KeyUsage names (digital_signature,
  # key_encipherment) and ExtKeyUsage names (server_auth, client_auth) —
  # there is no separate key_usage argument on this resource (checked
  # against the locked v4.3.0 schema).
  allowed_uses = [
    "server_auth",
    "client_auth",
    "digital_signature",
    "key_encipherment",
  ]
}

# (1) SG — Qdrant ports, with PEER traffic separated from CLIENT traffic:
#   - Inter-node (peer) rules are SELF-referencing (source = this SG) and
#     PERMANENT: Qdrant peers talk 6335 (Raft consensus) AND 6333/6334 (the
#     docs require all three between nodes — qdrant.tech/documentation/
#     security/ "Multi-node clusters need 6333/6334/6335 between nodes").
#     They must never be tightened away, or the cluster partitions.
#   - Client rules (6333 REST / 6334 gRPC): source became the D2 app-task SG
#     in Phase D2 (ecs_app.tf; the RULE descriptions say so) - the SG-level
#     description above stays as-committed because SG descriptions are
#     FORCE-NEW and a replacement would churn both prod nodes. The peers
#     keep serving each other via the self rules regardless. 6335 has NO
#     client rule at all: gossip is peers-only.
resource "aws_security_group" "qdrant" {
  name        = "${local.name_prefix}-qdrant"
  description = "Inbound Qdrant for the ${local.name_prefix} cluster: client 6333/6334 (VPC-wide until D2 tightens to the ECS task SG) + peer-only self rules on 6333/6334/6335."
  vpc_id      = aws_vpc.main.id

  ingress {
    description     = "Qdrant REST 6333 from app tasks (source tightened to the ECS task SG in D2)"
    from_port       = 6333
    to_port         = 6333
    protocol        = "tcp"
    security_groups = [aws_security_group.d2_app_task.id]
  }

  ingress {
    description     = "Qdrant gRPC 6334 from app tasks (core-api via QDRANT_CLUSTER_0_URL; source tightened to the ECS task SG in D2)"
    from_port       = 6334
    to_port         = 6334
    protocol        = "tcp"
    security_groups = [aws_security_group.d2_app_task.id]
  }

  # --- peer rules: self-referencing, PERMANENT (never replaced by D2) ---
  ingress {
    description = "Qdrant peer REST 6333 (inter-node; self rule - keep through D2)"
    from_port   = 6333
    to_port     = 6333
    protocol    = "tcp"
    self        = true
  }

  ingress {
    description = "Qdrant peer gRPC 6334 (inter-node; self rule - keep through D2)"
    from_port   = 6334
    to_port     = 6334
    protocol    = "tcp"
    self        = true
  }

  ingress {
    description = "Qdrant gossip 6335 - PEERS ONLY (Raft consensus; self rule; no client access by design)"
    from_port   = 6335
    to_port     = 6335
    protocol    = "tcp"
    self        = true
  }

  egress {
    description = "All egress (docker pulls the image; peers reach each other on 6333/6334/6335)"
    from_port   = 0
    to_port     = 0
    protocol    = "-1"
    cidr_blocks = ["0.0.0.0/0"]
  }

  tags = merge(local.common_tags, {
    Name  = "${local.name_prefix}-qdrant-sg"
    Phase = "C"
  })
}

# (2) Instance role — Session Manager access ONLY (runbook F4 node access,
# no SSH keys/ports). AmazonSSMManagedInstanceCore is the minimal managed
# policy for SSM registration + sessions; the nodes run Docker from Docker
# Hub and need no AWS data-plane permissions at all. Requires NAT (or
# ssm/ssmmessages/ec2messages interface endpoints) — NAT is on in tfvars.
resource "aws_iam_role" "qdrant_ssm" {
  name        = "${local.name_prefix}-qdrant-ssm"
  description = "Session Manager access for the ${local.name_prefix} Qdrant nodes (C4). No AWS data-plane permissions."

  assume_role_policy = jsonencode({
    Version = "2012-10-17"
    Statement = [
      {
        Effect    = "Allow"
        Principal = { Service = "ec2.amazonaws.com" }
        Action    = "sts:AssumeRole"
      },
    ]
  })

  tags = merge(local.common_tags, {
    Phase = "C"
  })
}

resource "aws_iam_role_policy_attachment" "qdrant_ssm" {
  role       = aws_iam_role.qdrant_ssm.name
  policy_arn = "arn:aws:iam::aws:policy/AmazonSSMManagedInstanceCore"
}

resource "aws_iam_instance_profile" "qdrant_ssm" {
  name = "${local.name_prefix}-qdrant-ssm"
  role = aws_iam_role.qdrant_ssm.name

  tags = merge(local.common_tags, {
    Phase = "C"
  })
}

# (3) Data volumes — one gp3 EBS per node for /qdrant/storage, encrypted to
# the foundation CMK. SEPARATE aws_ebs_volume resources (not inline
# ebs_block_device) so each volume carries its own prevent_destroy, its own
# tags, its own ARN for the AWS Backup selection, and OUTLIVES instance
# replacement (user_data_replace_on_change / instance-type bumps) — the
# collections survive with their filesystems intact.
resource "aws_ebs_volume" "qdrant_storage" {
  for_each = toset(["primary", "secondary"])

  availability_zone = each.key == "primary" ? local.az_names[0] : local.az_names[1]
  type              = "gp3"
  size              = var.qdrant_storage_gb

  encrypted  = true
  kms_key_id = aws_kms_key.foundation.arn

  tags = merge(local.common_tags, {
    Name    = "${local.name_prefix}-qdrant-${each.key}-storage"
    Phase   = "C"
    Service = "qdrant"
  })

  # prevent_destroy must be a literal bool (Terraform forbids a variable
  # here; applies to every for_each instance). These volumes hold the vector
  # collections — the ONLY copy (Qdrant replication protects against node
  # loss, not against volume deletion) — so prevent_destroy lives HERE, on
  # the state-bearing resource, and NOT on the replaceable instances. To
  # destroy for a greenfield teardown, flip this to false IN CODE (the
  # break-glass) — see README "Teardown". Mirrors rds.tf / elasticache.tf /
  # s3.tf.
  lifecycle {
    prevent_destroy = true
  }
}

# (4) Primary node — private subnet 0, pinned IP. Runs qdrant with
# --uri https://<own ip>:6335 (the advertised gossip address over p2p TLS,
# mirroring the compose primary's --uri http://qdrant_primary:6335 shape).
resource "aws_instance" "qdrant_primary" {
  ami                         = data.aws_ssm_parameter.al2023_arm64.value
  instance_type               = var.qdrant_instance_type
  availability_zone           = local.az_names[0]
  subnet_id                   = aws_subnet.private[0].id
  private_ip                  = local.qdrant_private_ips.primary
  associate_public_ip_address = false
  vpc_security_group_ids      = [aws_security_group.qdrant.id]
  iam_instance_profile        = aws_iam_instance_profile.qdrant_ssm.name

  # IMDSv2 only (token-required metadata).
  metadata_options {
    http_endpoint               = "enabled"
    http_tokens                 = "required"
    http_put_response_hop_limit = 1
  }

  # Root = OS only (ephemeral, dies with the instance); the collections live
  # on the separate aws_ebs_volume. Encrypted to the foundation CMK.
  root_block_device {
    volume_type           = "gp3"
    volume_size           = 8
    encrypted             = true
    kms_key_id            = aws_kms_key.foundation.arn
    delete_on_termination = true

    tags = merge(local.common_tags, {
      Name    = "${local.name_prefix}-qdrant-primary-root"
      Phase   = "C"
      Service = "qdrant"
    })
  }

  user_data = templatefile("${path.module}/scripts/qdrant-user-data.sh.tftpl", {
    role         = "primary"
    api_key      = var.qdrant_api_key
    qdrant_image = var.qdrant_image
    # Primary advertises ITS OWN gossip address over p2p TLS (compose-shape
    # parity: --uri https://<own ip>:6335).
    qdrant_uri       = "https://${local.qdrant_private_ips.primary}:6335"
    qdrant_bootstrap = ""
    # The EXACT data volume this node must boot from — the bootstrap script
    # matches it by NVMe serial (volume ID, hyphen dropped) and refuses to
    # start Qdrant until it is mounted (fail-closed; see .tftpl header).
    volume_id = aws_ebs_volume.qdrant_storage["primary"].id
    # TLS material (service + peer TLS + internal auth; see section (0)).
    tls_ca_pem   = tls_self_signed_cert.qdrant_ca.cert_pem
    tls_cert_pem = tls_locally_signed_cert.qdrant_node["primary"].cert_pem
    tls_key_pem  = tls_private_key.qdrant_node["primary"].private_key_pem
  })

  # Any user_data change (API-key/cert rotation, image bump) replaces BOTH
  # nodes' instances in a full plan; the README "Staged rollout" runbook does
  # it one node at a time via targeted applies. Safe by design — pinned IPs +
  # retained volumes re-form the cluster.
  user_data_replace_on_change = true

  # EC2's own termination guard, mirroring db_deletion_protection (C1): the
  # console/API Terminate action fails until the var is explicitly flipped.
  # This is the ONLY instance-level deletion guard ON PURPOSE: instances are
  # replaceable compute, so no Terraform prevent_destroy here — otherwise the
  # documented replacement path (key/image/AMI roll, README "Staged rollout")
  # would be unplannable. The DATA lives on aws_ebs_volume, which keeps its
  # own prevent_destroy and re-attaches to replacements.
  disable_api_termination = var.qdrant_deletion_protection

  tags = merge(local.common_tags, {
    Name    = "${local.name_prefix}-qdrant-primary"
    Phase   = "C"
    Service = "qdrant"
  })

  depends_on = [aws_iam_role_policy_attachment.qdrant_ssm]
}

# (5) Secondary node — private subnet 1 (other AZ), pinned IP. Joins the
# primary via --bootstrap (compose parity: --bootstrap
# http://qdrant_primary:6335 --uri http://qdrant_secondary:6335). With
# replication_factor=2 in create_collection every shard has a copy per node.
resource "aws_instance" "qdrant_secondary" {
  ami                         = data.aws_ssm_parameter.al2023_arm64.value
  instance_type               = var.qdrant_instance_type
  availability_zone           = local.az_names[1]
  subnet_id                   = aws_subnet.private[1].id
  private_ip                  = local.qdrant_private_ips.secondary
  associate_public_ip_address = false
  vpc_security_group_ids      = [aws_security_group.qdrant.id]
  iam_instance_profile        = aws_iam_instance_profile.qdrant_ssm.name

  metadata_options {
    http_endpoint               = "enabled"
    http_tokens                 = "required"
    http_put_response_hop_limit = 1
  }

  root_block_device {
    volume_type           = "gp3"
    volume_size           = 8
    encrypted             = true
    kms_key_id            = aws_kms_key.foundation.arn
    delete_on_termination = true

    tags = merge(local.common_tags, {
      Name    = "${local.name_prefix}-qdrant-secondary-root"
      Phase   = "C"
      Service = "qdrant"
    })
  }

  user_data = templatefile("${path.module}/scripts/qdrant-user-data.sh.tftpl", {
    role         = "secondary"
    api_key      = var.qdrant_api_key
    qdrant_image = var.qdrant_image
    qdrant_uri   = "https://${local.qdrant_private_ips.secondary}:6335"
    # The bootstrap peer is the PRIMARY over p2p TLS (must be up first —
    # hence the depends_on below; cloud-init retries the pull but
    # --bootstrap needs the primary answering on 6335, which systemd
    # Restart=always covers).
    qdrant_bootstrap = "--bootstrap https://${local.qdrant_private_ips.primary}:6335"
    # Fail-closed volume identity for this node (see the primary's comment).
    volume_id = aws_ebs_volume.qdrant_storage["secondary"].id
    # TLS material (service + peer TLS + internal auth; see section (0)).
    tls_ca_pem   = tls_self_signed_cert.qdrant_ca.cert_pem
    tls_cert_pem = tls_locally_signed_cert.qdrant_node["secondary"].cert_pem
    tls_key_pem  = tls_private_key.qdrant_node["secondary"].private_key_pem
  })

  user_data_replace_on_change = true

  # EC2's own termination guard, mirroring db_deletion_protection (C1) —
  # same var as the primary, and likewise the ONLY instance-level guard:
  # replaceable compute gets no prevent_destroy (see the primary's comment).
  disable_api_termination = var.qdrant_deletion_protection

  tags = merge(local.common_tags, {
    Name    = "${local.name_prefix}-qdrant-secondary"
    Phase   = "C"
    Service = "qdrant"
  })

  # Deliberately NO depends_on the primary: the nodes are independent
  # resources, and the cross-instance edge (removed 2026-09-01) silently
  # pulled BOTH into any targeted plan - breaking the staged-rollout
  # runbook's one-node-at-a-time replacement (#128).
  depends_on = [aws_iam_role_policy_attachment.qdrant_ssm]
}

# (6) Attach the data volumes. /dev/sdf lands as an NVMe device on AL2023
# (name not guaranteed — Nitro enumeration is unstable); user_data identifies
# the EXACT volume by its NVMe serial (volume ID, hyphen dropped — the
# AWS-documented mapping) and refuses to start Qdrant until it is mounted,
# so the device name is advisory. stop_instance_before_detaching keeps the
# sequence clean on instance replacement.
# TWO single-reference attachments (not one for_each): a shared expression
# referencing BOTH instances (the old ternary) made either attachment
# untargetable without dragging the OTHER node into the plan - breaking the
# staged-rollout runbook's exact replacement command (#128). The moved
# blocks below migrate the addresses with zero detach/reattach.
resource "aws_volume_attachment" "qdrant_storage_primary" {
  device_name = "/dev/sdf"
  volume_id   = aws_ebs_volume.qdrant_storage["primary"].id
  instance_id = aws_instance.qdrant_primary.id

  stop_instance_before_detaching = true
}

resource "aws_volume_attachment" "qdrant_storage_secondary" {
  device_name = "/dev/sdf"
  volume_id   = aws_ebs_volume.qdrant_storage["secondary"].id
  instance_id = aws_instance.qdrant_secondary.id

  stop_instance_before_detaching = true
}

moved {
  from = aws_volume_attachment.qdrant_storage["primary"]
  to   = aws_volume_attachment.qdrant_storage_primary
}

moved {
  from = aws_volume_attachment.qdrant_storage["secondary"]
  to   = aws_volume_attachment.qdrant_storage_secondary
}

# (7) AWS Backup — daily snapshots of the two data volumes into a dedicated
# vault (foundation CMK), 30-day retention (validated var). Restores are the
# F4 Qdrant-failover runbook's path (snapshot -> new volume -> attach ->
# remount by LABEL -> node re-joins). The selection needs an explicit
# service role (required argument in provider v6): the AWS-managed
# AWSBackupServiceRolePolicyForBackup on a backup.amazonaws.com-trusted role
# is the documented backup-service shape.
resource "aws_iam_role" "qdrant_backup" {
  name        = "${local.name_prefix}-qdrant-backup"
  description = "AWS Backup service role for the ${local.name_prefix} Qdrant data-volume snapshots (C4)."

  assume_role_policy = jsonencode({
    Version = "2012-10-17"
    Statement = [
      {
        Effect    = "Allow"
        Principal = { Service = "backup.amazonaws.com" }
        Action    = "sts:AssumeRole"
      },
    ]
  })

  tags = merge(local.common_tags, {
    Phase = "C"
  })
}

resource "aws_iam_role_policy_attachment" "qdrant_backup" {
  role       = aws_iam_role.qdrant_backup.name
  policy_arn = "arn:aws:iam::aws:policy/service-role/AWSBackupServiceRolePolicyForBackup"
}

resource "aws_backup_vault" "qdrant" {
  name        = "${local.name_prefix}-qdrant-backup-vault"
  kms_key_arn = aws_kms_key.foundation.arn

  tags = merge(local.common_tags, {
    Name  = "${local.name_prefix}-qdrant-backup-vault"
    Phase = "C"
  })
}

resource "aws_backup_plan" "qdrant" {
  name = "${local.name_prefix}-qdrant-backup-plan"

  rule {
    rule_name         = "daily"
    target_vault_name = aws_backup_vault.qdrant.name
    schedule          = "cron(0 16 * * ? *)" # daily 16:00 UTC (~02:00/03:00 AEST) — same window family as the C2 snapshot_window
    start_window      = 60                   # minutes; must be < completion_window
    completion_window = 120

    lifecycle {
      delete_after = var.qdrant_backup_retention_days
    }
  }

  tags = merge(local.common_tags, {
    Name  = "${local.name_prefix}-qdrant-backup-plan"
    Phase = "C"
  })
}

resource "aws_backup_selection" "qdrant_storage" {
  name = "${local.name_prefix}-qdrant-storage-volumes"

  plan_id      = aws_backup_plan.qdrant.id
  iam_role_arn = aws_iam_role.qdrant_backup.arn
  # Explicit ARNs (not tag-based): the reviewed diff IS the selection — no
  # other resource can drift into the plan by acquiring a tag.
  resources = [aws_ebs_volume.qdrant_storage["primary"].arn, aws_ebs_volume.qdrant_storage["secondary"].arn]

  depends_on = [aws_iam_role_policy_attachment.qdrant_backup]
}
