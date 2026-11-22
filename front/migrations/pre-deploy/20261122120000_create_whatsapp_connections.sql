/*
Statement 0 — the WhatsApp Connection table (ticket #459; CONTEXT.md
"WhatsApp Connection"): one live row per workspace, created by the
Embedded Signup connect flow, soft-deleted on disconnect.
*/
SET lock_timeout = '5s';

CREATE TABLE "public"."whatsapp_connections"
(
  "createdAt"          TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT NOW(),
  "updatedAt"          TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT NOW(),
  "workspaceId"        BIGINT                   NOT NULL REFERENCES "public"."workspaces" ("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  "wabaId"             CHARACTER VARYING(64)    NOT NULL,
  "phoneNumberId"      CHARACTER VARYING(64)    NOT NULL,
  "displayPhoneNumber" CHARACTER VARYING(32),
  "verifiedName"       CHARACTER VARYING(255),
  "oauthConnectionId"  CHARACTER VARYING(128)   NOT NULL,
  "catalogState"       JSONB                    NOT NULL DEFAULT '[]'::jsonb,
  "deletedAt"          TIMESTAMP WITH TIME ZONE,
  "id"                 BIGSERIAL,
  PRIMARY KEY ("id")
);

/*
Statement 1 — one live connection per workspace (BACK13: the FK index).
*/
SET SESSION statement_timeout = 1200000;
SET SESSION lock_timeout = 3000;
CREATE UNIQUE INDEX CONCURRENTLY "whatsapp_connections_workspace_live_idx"
  ON "public"."whatsapp_connections" ("workspaceId")
  WHERE "deletedAt" IS NULL;

/*
Statement 2 — webhook routing lookups (phone_number_id -> workspace).
*/
SET SESSION statement_timeout = 1200000;
SET SESSION lock_timeout = 3000;
CREATE INDEX CONCURRENTLY "whatsapp_connections_phone_number_id_idx"
  ON "public"."whatsapp_connections" ("phoneNumberId");
