-- ⚠️  CUTOVER-COUPLED MIGRATION — DO NOT LET THIS APPLY ON A ROUTINE DEPLOY.
-- This file renames schema objects the pre-rebrand code still references.
-- It must apply only inside the UDAY_REBRAND_CUTOVER.md sequence (step 6,
-- after the connectors drain). If you are deploying this image for any
-- other reason, stop and read UDAY_REBRAND_CUTOVER.md first.
-- Phase-2 rebrand: rename legacy-named schema objects to their rebranded
-- forms, matching the renamed sequelize models. Catalog-only renames: instant,
-- no rewrites; constraints and foreign keys follow automatically.
--
-- Guarded: on a fresh database the initial pre-deploy migration already
-- creates the rebranded names, so every statement here is a no-op there.
-- On databases provisioned before the rebrand, the renames apply once.

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM information_schema.columns
             WHERE table_name = 'users' AND column_name = 'isDustSuperUser') THEN
    ALTER TABLE "users" RENAME COLUMN "isDustSuperUser" TO "isUdaySuperUser";
  END IF;
  IF EXISTS (SELECT 1 FROM information_schema.columns
             WHERE table_name = 'apps' AND column_name = 'dustAPIProjectId') THEN
    ALTER TABLE "apps" RENAME COLUMN "dustAPIProjectId" TO "udayAPIProjectId";
  END IF;
  IF EXISTS (SELECT 1 FROM information_schema.columns
             WHERE table_name = 'data_sources' AND column_name = 'dustAPIProjectId') THEN
    ALTER TABLE "data_sources" RENAME COLUMN "dustAPIProjectId" TO "udayAPIProjectId";
  END IF;
  IF EXISTS (SELECT 1 FROM information_schema.columns
             WHERE table_name = 'data_sources' AND column_name = 'dustAPIDataSourceId') THEN
    ALTER TABLE "data_sources" RENAME COLUMN "dustAPIDataSourceId" TO "udayAPIDataSourceId";
  END IF;
  IF EXISTS (SELECT 1 FROM information_schema.columns
             WHERE table_name = 'runs' AND column_name = 'dustRunId') THEN
    ALTER TABLE "runs" RENAME COLUMN "dustRunId" TO "udayRunId";
  END IF;
  IF to_regclass('public.data_sources_dust_a_p_i_project_id') IS NOT NULL
     AND to_regclass('public.data_sources_uday_a_p_i_project_id') IS NULL THEN
    ALTER INDEX "data_sources_dust_a_p_i_project_id" RENAME TO "data_sources_uday_a_p_i_project_id";
  END IF;
  IF to_regclass('public.runs_dust_run_id') IS NOT NULL
     AND to_regclass('public.runs_uday_run_id') IS NULL THEN
    ALTER INDEX "runs_dust_run_id" RENAME TO "runs_uday_run_id";
  END IF;
  IF to_regclass('public.dust_app_secrets') IS NOT NULL
     AND to_regclass('public.uday_app_secrets') IS NULL THEN
    ALTER TABLE "dust_app_secrets" RENAME TO "uday_app_secrets";
  END IF;
  IF to_regclass('public.dust_app_secrets_workspace_id') IS NOT NULL
     AND to_regclass('public.uday_app_secrets_workspace_id') IS NULL THEN
    ALTER INDEX "dust_app_secrets_workspace_id" RENAME TO "uday_app_secrets_workspace_id";
  END IF;
  IF EXISTS (SELECT 1 FROM pg_class WHERE relkind = 'S' AND relname = 'dust_app_secrets_id_seq')
     AND NOT EXISTS (SELECT 1 FROM pg_class WHERE relkind = 'S' AND relname = 'uday_app_secrets_id_seq') THEN
    ALTER SEQUENCE "dust_app_secrets_id_seq" RENAME TO "uday_app_secrets_id_seq";
  END IF;
END $$;

-- Persisted provider values move with the schema (idempotent by WHERE).
UPDATE "data_sources" SET "connectorProvider" = 'uday_project' WHERE "connectorProvider" = 'dust_project';
