# ---------------------------------------------------------------------------
# Phase C1 — Production RDS (PostgreSQL), fresh-create (Path A).
#
# Strategy (revised 2026-08-13): provision a BRAND-NEW, empty RDS instance in
# the prod account + foundation VPC, then create the 5 app databases + the
# prossima_app app role post-apply (scripts/init-app-databases.sql) and run
# migrations (AWS_MIGRATION_MANUAL_STEPS.md §R3). This replaces the earlier
# snapshot-restore (Path B).
#
# Why fresh-create (not snapshot-restore): the throwaway `reminder-agent-prod`
# lived in a DIFFERENT AWS account and was encrypted with AWS's default key
# (alias/aws/rds), which cannot be shared cross-account. Carrying its snapshot
# into this account would have required the full cross-account encrypted-
# snapshot dance (source CMK + share snapshot+key + copy under the foundation
# CMK + restore) — and it carried no data worth preserving. Fresh-create
# sidesteps all of that and yields a clean migration ledger.
#
# Engine version, allocated storage, and storage type are DECLARED here (Path A
# creates rather than restores, so nothing is inherited). The master password is
# RDS/Secrets-Manager-managed (manage_master_user_password = true) so no secret
# ever lands in Terraform state; the operator fetches the master secret from
# Secrets Manager to bootstrap the app DBs + role.
#
# The throwaway `reminder-agent-prod` is NOT referenced here at all; it is
# retired manually after cutover.
#
# PRE-APPLY (operator — apply is gated on the B2 verdict, issue #3):
#   - Pick a real Postgres 16.x for var.db_engine_version (PG family is postgres16).
#   - `terraform plan` must be clean (no unexpected diff) before apply.
# ---------------------------------------------------------------------------

# (1) Private subnet group for the primary (+ replica). Uses the B1 private
# subnets across AZs; RDS requires a subnet group spanning >=2 AZs for Multi-AZ
# (az_count is validated 2-4 in variables.tf).
resource "aws_db_subnet_group" "app" {
  name        = "${local.name_prefix}-db-subnet-group"
  description = "Private subnets for the ${local.name_prefix} RDS instances (Phase C1)."
  subnet_ids  = aws_subnet.private[*].id

  tags = merge(local.common_tags, {
    Name  = "${local.name_prefix}-db-subnet-group"
    Phase = "C"
  })
}

# (2) Parameter group — force SSL server-side (DoD: SHOW ssl = on). The app
# negotiates TLS in-process (DB_SSL / CORE_DB_TLS, default require) and the DSNs
# carry no ?sslmode=, so server-side rds.force_ssl is what guarantees the wire
# is encrypted. rds.force_ssl is static -> apply_method = pending-reboot; on a
# fresh instance the PG applies at first boot.
#
# name_prefix (NOT a fixed name) so lifecycle.create_before_destroy can stand a
# replacement parameter group up alongside the in-use one — a fixed name would
# collide and the hook could never fire.
resource "aws_db_parameter_group" "app" {
  name_prefix = "${local.name_prefix}-postgres16-"
  # NOTE: description is left EXACTLY as-is on purpose - changing it forces a
  # PG REPLACEMENT (provider ForceNew; the name_prefix then regenerates the
  # name and create_before_destroy stands up a new PG), which the in-place
  # parameter additions do not need. The DBM parameters below are the change;
  # keep the diff minimal.
  description = "PostgreSQL 16 params for ${local.name_prefix} - force_ssl."
  family      = "postgres16"

  parameter {
    name         = "rds.force_ssl"
    value        = "1"
    apply_method = "pending-reboot"
  }

  # DBM (spec #283): pg_stat_statements preload + sampling. The three
  # postmaster-level GUCs (shared_preload_libraries, pg_stat_statements.max,
  # track_activity_query_size) are STATIC -> pending-reboot; they land at the
  # T2 maintenance-window reboot, not at the parameter-group association
  # modify. The three dynamic ones apply immediately on association.
  parameter {
    name         = "shared_preload_libraries"
    value        = "pg_stat_statements"
    apply_method = "pending-reboot"
  }
  parameter {
    name         = "track_activity_query_size"
    value        = "4096"
    apply_method = "pending-reboot"
  }
  parameter {
    name         = "pg_stat_statements.max"
    value        = "10000"
    apply_method = "pending-reboot"
  }
  parameter {
    name  = "pg_stat_statements.track"
    value = "ALL"
  }
  parameter {
    name  = "pg_stat_statements.track_utility"
    value = "off"
  }
  parameter {
    name  = "track_io_timing"
    value = "on"
  }

  # create_before_destroy so a param change that requires a new PG does not
  # delete the in-use PG before its replacement exists (paired with name_prefix).
  lifecycle {
    create_before_destroy = true
  }

  tags = merge(local.common_tags, {
    Name  = "${local.name_prefix}-postgres16-pg"
    Phase = "C"
  })
}

# (3) SG — Postgres 5432 from inside the foundation VPC. IAM/SG-convergence:
# the source is `var.vpc_cidr` now (no ECS task SG exists yet); Phase D2
# tightens it to the ECS task security group. Egress is left open (the DB does
# not initiate, but Enhanced Monitoring / log export may, post-D7).
resource "aws_security_group" "rds" {
  name        = "${local.name_prefix}-rds"
  description = "Inbound Postgres (5432) from the VPC for the ${local.name_prefix} RDS instances."
  vpc_id      = aws_vpc.main.id

  ingress {
    description     = "Postgres from the D2 app-task SG (tightened from vpc_cidr in Phase D2)"
    from_port       = 5432
    to_port         = 5432
    protocol        = "tcp"
    security_groups = [aws_security_group.d2_app_task.id]
  }

  # DBM (spec #283): the dedicated datadog-agent monitoring task - 5432 only,
  # no other widening.
  ingress {
    description     = "Postgres from the DBM datadog-agent task SG"
    from_port       = 5432
    to_port         = 5432
    protocol        = "tcp"
    security_groups = [aws_security_group.datadog_agent.id]
  }

  egress {
    description = "All egress (DB does not initiate; retained for monitoring/log export)"
    from_port   = 0
    to_port     = 0
    protocol    = "-1"
    cidr_blocks = ["0.0.0.0/0"]
  }

  tags = merge(local.common_tags, {
    Name  = "${local.name_prefix}-rds-sg"
    Phase = "C"
  })
}

# (4) Primary — fresh, empty instance in the foundation VPC.
#
# Multi-AZ gives a synchronous standby in a second AZ (HA); storage is encrypted
# to the foundation CMK. availability_zone is left NULL under Multi-AZ: pinning
# the primary's AZ while Multi-AZ is on is unnecessary and RDS picks the
# standby's AZ itself (only set it for the single-AZ case).
#
# No initial app DB is declared: RDS creates the default `postgres` database;
# the 5 app DBs + the prossima_app role are created post-apply
# (scripts/init-app-databases.sql) by an operator who can reach the private
# instance (README "Operator steps").
#
# Deletion is FAIL-CLOSED by design (issue #7: the prod instance must never be
# destroyed once it holds real data): deletion_protection defaults to true,
# final-snapshot skip defaults to false, and lifecycle.prevent_destroy requires
# an explicit code change to destroy. Break-glass procedure: README "Teardown".
resource "aws_db_instance" "primary" {
  identifier = "${local.name_prefix}-db-primary"

  # Apply modifications immediately (Oct 2026 cost program): sizing/HA
  # flips (MultiAZ, retention) must land when applied, not in the random
  # per-instance maintenance window. The specific changes ridden so far
  # (MultiAZ->single, retention) are client-non-disruptive; future engine
  # version bumps will want a deliberate window instead.
  apply_immediately = true

  engine         = "postgres"
  engine_version = var.db_engine_version
  instance_class = var.db_instance_class

  storage_type      = "gp3"
  allocated_storage = var.db_allocated_storage_gb

  multi_az = var.db_multi_az
  # availability_zone stays NULL in BOTH modes (#272 near-miss, Oct 2026):
  # pinning it on a Multi-AZ->single-AZ flip forces Terraform to plan a
  # full REPLACE of the instance (prevent_destroy caught it). Leave null
  # and RDS keeps the primary's current AZ when the standby drops — an
  # in-place modify.
  availability_zone = null

  # Master user: `postgres` is the RDS default and is valid. The app never logs
  # in as the master — it uses the prossima_app role created post-apply. The
  # password is RDS-managed in Secrets Manager, so it is never in TF state.
  username                    = "postgres"
  manage_master_user_password = true

  storage_encrypted = true
  kms_key_id        = aws_kms_key.foundation.arn

  publicly_accessible    = false
  db_subnet_group_name   = aws_db_subnet_group.app.name
  parameter_group_name   = aws_db_parameter_group.app.name
  vpc_security_group_ids = [aws_security_group.rds.id]

  backup_retention_period = var.db_backup_retention_days
  copy_tags_to_snapshot   = true

  deletion_protection       = var.db_deletion_protection
  skip_final_snapshot       = var.db_skip_final_snapshot
  final_snapshot_identifier = var.db_skip_final_snapshot ? null : "${local.name_prefix}-db-primary-final"

  # Performance Insights off at the small class; flip on when bumping class.
  performance_insights_enabled = false

  tags = merge(local.common_tags, {
    Name  = "${local.name_prefix}-db-primary"
    Phase = "C"
  })

  # prevent_destroy must be a literal bool (Terraform forbids a variable here).
  # To destroy for a greenfield teardown, flip this to false IN CODE (the
  # break-glass) and set db_deletion_protection=false + db_skip_final_snapshot=true
  # in tfvars — see README "Teardown". This is the explicit config change issue
  # #7 requires before the prod instance can be torn down.
  lifecycle {
    prevent_destroy = true
  }
}

# (5) Read replica — async replica of the primary in a different AZ. Feeds the
# 4 *_READ_REPLICA_URI env vars (front runtime + production_checks + core
# backfill tools). Single-AZ to keep cost down; inherits engine/version/storage
# + encryption from the primary. backup_retention_period > 0 so the replica is
# promotable. Toggle off with var.db_create_read_replica=false for a cheaper
# first apply (the replica env vars then alias the primary until re-enabled).
#
# replicate_source_db MUST be the primary ARN (not .id): provider v6 rejects a
# non-ARN source when an explicit db_subnet_group_name is present. Replicas also
# have their own deletion rules — RDS requires read-replica deletion to SKIP the
# final snapshot, so skip_final_snapshot is hardcoded true and the replica does
# NOT share the primary's skip/deletion knobs.
resource "aws_db_instance" "replica" {
  count = var.db_create_read_replica ? 1 : 0

  identifier = "${local.name_prefix}-db-replica"

  replicate_source_db = aws_db_instance.primary.arn
  instance_class      = var.db_instance_class
  availability_zone   = local.az_names[1]

  publicly_accessible    = false
  db_subnet_group_name   = aws_db_subnet_group.app.name
  parameter_group_name   = aws_db_parameter_group.app.name
  vpc_security_group_ids = [aws_security_group.rds.id]

  backup_retention_period = var.db_backup_retention_days
  copy_tags_to_snapshot   = true

  # Replicas are disposable: no deletion_protection, always skip the final
  # snapshot (RDS contract for read replicas).
  skip_final_snapshot = true

  tags = merge(local.common_tags, {
    Name  = "${local.name_prefix}-db-replica"
    Phase = "C"
  })
}
