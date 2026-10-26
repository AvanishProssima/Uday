-- ⚠️  CUTOVER-COUPLED MIGRATION — DO NOT LET THIS APPLY ON A ROUTINE DEPLOY.
-- This file renames schema objects the pre-rebrand code still references.
-- It must apply only inside the UDAY_REBRAND_CUTOVER.md sequence (step 6,
-- after the connectors drain). If you are deploying this image for any
-- other reason, stop and read UDAY_REBRAND_CUTOVER.md first.
-- Phase-2 rebrand: rename legacy-named schema objects to their rebranded
-- forms, matching the renamed models. Catalog-only renames: instant, no
-- rewrites; constraints and foreign keys follow automatically.
--
-- Guarded: on a fresh database the initial pre-deploy migration already
-- creates the rebranded names, so every statement here is a no-op there.
-- On databases provisioned before the rebrand, the renames apply once.

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM information_schema.columns
             WHERE table_name = 'google_drive_files' AND column_name = 'dustFileId') THEN
    ALTER TABLE "google_drive_files" RENAME COLUMN "dustFileId" TO "udayFileId";
  END IF;
  IF EXISTS (SELECT 1 FROM information_schema.columns
             WHERE table_name = 'microsoft_bot_messages' AND column_name = 'dustConversationId') THEN
    ALTER TABLE "microsoft_bot_messages" RENAME COLUMN "dustConversationId" TO "udayConversationId";
  END IF;
  IF EXISTS (SELECT 1 FROM information_schema.columns
             WHERE table_name = 'microsoft_bot_messages' AND column_name = 'dustAgentMessageId') THEN
    ALTER TABLE "microsoft_bot_messages" RENAME COLUMN "dustAgentMessageId" TO "udayAgentMessageId";
  END IF;
  IF to_regclass('public.microsoft_bot_messages_connector_id_dust_conversation_id') IS NOT NULL
     AND to_regclass('public.microsoft_bot_messages_connector_id_uday_conversation_id') IS NULL THEN
    ALTER INDEX "microsoft_bot_messages_connector_id_dust_conversation_id" RENAME TO "microsoft_bot_messages_connector_id_uday_conversation_id";
  END IF;
  IF to_regclass('public.dust_project_configurations') IS NOT NULL
     AND to_regclass('public.uday_project_configurations') IS NULL THEN
    ALTER TABLE "dust_project_configurations" RENAME TO "uday_project_configurations";
  END IF;
  IF to_regclass('public.dust_project_configurations_connector_id') IS NOT NULL
     AND to_regclass('public.uday_project_configurations_connector_id') IS NULL THEN
    ALTER INDEX "dust_project_configurations_connector_id" RENAME TO "uday_project_configurations_connector_id";
  END IF;
  IF to_regclass('public.dust_project_configurations_project_id') IS NOT NULL
     AND to_regclass('public.uday_project_configurations_project_id') IS NULL THEN
    ALTER INDEX "dust_project_configurations_project_id" RENAME TO "uday_project_configurations_project_id";
  END IF;
  IF to_regclass('public.dust_project_conversations') IS NOT NULL
     AND to_regclass('public.uday_project_conversations') IS NULL THEN
    ALTER TABLE "dust_project_conversations" RENAME TO "uday_project_conversations";
  END IF;
  IF to_regclass('public.dust_project_conversations_conversation_id') IS NOT NULL
     AND to_regclass('public.uday_project_conversations_conversation_id') IS NULL THEN
    ALTER INDEX "dust_project_conversations_conversation_id" RENAME TO "uday_project_conversations_conversation_id";
  END IF;
  IF to_regclass('public.dust_project_conversations_connector_id_conversation_id') IS NOT NULL
     AND to_regclass('public.uday_project_conversations_connector_id_conversation_id') IS NULL THEN
    ALTER INDEX "dust_project_conversations_connector_id_conversation_id" RENAME TO "uday_project_conversations_connector_id_conversation_id";
  END IF;
  IF to_regclass('public.dust_project_conversations_connector_id_source_updated_at') IS NOT NULL
     AND to_regclass('public.uday_project_conversations_connector_id_source_updated_at') IS NULL THEN
    ALTER INDEX "dust_project_conversations_connector_id_source_updated_at" RENAME TO "uday_project_conversations_connector_id_source_updated_at";
  END IF;
  IF to_regclass('public.dust_project_conversations_connector_id_project_id_conversation') IS NOT NULL
     AND to_regclass('public.uday_project_conversations_connector_id_project_id_conversation') IS NULL THEN
    ALTER INDEX "dust_project_conversations_connector_id_project_id_conversation" RENAME TO "uday_project_conversations_connector_id_project_id_conversation";
  END IF;
  IF to_regclass('public.dust_project_mount_files') IS NOT NULL
     AND to_regclass('public.uday_project_mount_files') IS NULL THEN
    ALTER TABLE "dust_project_mount_files" RENAME TO "uday_project_mount_files";
  END IF;
  IF to_regclass('public.dust_project_mount_files_connector_id_scoped_path') IS NOT NULL
     AND to_regclass('public.uday_project_mount_files_connector_id_scoped_path') IS NULL THEN
    ALTER INDEX "dust_project_mount_files_connector_id_scoped_path" RENAME TO "uday_project_mount_files_connector_id_scoped_path";
  END IF;
  IF to_regclass('public.dust_project_mount_files_connector_id_source_updated_at') IS NOT NULL
     AND to_regclass('public.uday_project_mount_files_connector_id_source_updated_at') IS NULL THEN
    ALTER INDEX "dust_project_mount_files_connector_id_source_updated_at" RENAME TO "uday_project_mount_files_connector_id_source_updated_at";
  END IF;
  IF to_regclass('public.dust_project_mount_files_connector_project_scoped') IS NOT NULL
     AND to_regclass('public.uday_project_mount_files_connector_project_scoped') IS NULL THEN
    ALTER INDEX "dust_project_mount_files_connector_project_scoped" RENAME TO "uday_project_mount_files_connector_project_scoped";
  END IF;
END $$;

-- Persisted provider values move with the schema (idempotent by WHERE).
UPDATE "configurations" SET "type" = 'uday_project' WHERE "type" = 'dust_project';
