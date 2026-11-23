/*
Statement 0 — the workspace's WhatsApp Agent (ticket #462): the agent sId an
admin designated to answer inbound chats. NULL = nothing designated, and
resolution falls through to the workspace default. No foreign key on purpose:
an agent sId survives the agent's new versions, and a since-deleted
designation must fall through at resolution time rather than block a delete.

Additive, nullable, no default rewrite: an instant, metadata-only change on a
table with one live row per workspace.
*/
SET lock_timeout = '5s';

ALTER TABLE "public"."whatsapp_connections"
  ADD COLUMN "whatsappAgentConfigurationId" CHARACTER VARYING(255);
