-- Phase C1 operator step — initialise the 5 app databases + the app role on a
-- FRESH (Path A) RDS instance.
--
-- WHEN TO RUN: once, on the NEW primary endpoint, AFTER the `terraform apply`
-- that created the empty instance, and BEFORE running migrations / pointing
-- .env at it. Run as the MASTER user (postgres) against the default `postgres`
-- database (the one RDS creates automatically when no db_name is declared).
--
-- HOW (the private instance is reached via an SSM bastion — see README
-- "Operator steps". The -v app_password is the prossima_app role password:
-- NEVER commit it — generate one and pass it through the environment):
--
--   psql -X -v ON_ERROR_STOP=1 \
--     -h <rds_primary_endpoint> -U postgres -d postgres \
--     -v app_password="$PROSSIMA_APP_PASSWORD" \
--     -f infra/aws/scripts/init-app-databases.sql
--
-- Do NOT add --single-transaction: CREATE DATABASE cannot run inside a
-- transaction block. -v ON_ERROR_STOP=1 still aborts on the first error so the
-- run fails closed (unlike plain `psql -f`, which continues after errors).
--
-- Idempotency: CREATE DATABASE / CREATE ROLE error if the object already
-- exists, so this is intended to run exactly once on a fresh instance.
-- Re-running on an already-initialised instance errors out safely at the first
-- existing object rather than partially mutating it.

-- (1) App role. CREATEDB is required: front's migration `:generate` step builds
-- a shadow database (AWS_MIGRATION_MANUAL_STEPS.md §R1). Owning the databases
-- below grants it full DDL + data on each.
CREATE ROLE prossima_app LOGIN PASSWORD :'app_password' CREATEDB;

-- (2) The 5 application databases, owned by the app role.
CREATE DATABASE uday_front            OWNER prossima_app;
CREATE DATABASE uday_connectors       OWNER prossima_app;
CREATE DATABASE uday_api              OWNER prossima_app;
CREATE DATABASE uday_oauth            OWNER prossima_app;
CREATE DATABASE uday_databases_store  OWNER prossima_app;
