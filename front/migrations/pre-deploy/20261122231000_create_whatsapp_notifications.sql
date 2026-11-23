/*
Statement 0 — the notification queue (ticket #461): every NON-immediate
WhatsApp send is a row here — explicit one-off reminders (the agent tool's
send_reminder; CONTEXT.md "Reminder"), due-date sweep reminders (24h-before
/ at-due per assignee) and the daily due-soon digest. `releaseAt` is stored
already quiet-shifted (21:00-08:00 IST hold-and-release); the unique
(workspace, dedupeKey) index is the fire-once guarantee; the atomic
claim (queued/held -> sending) makes the per-reminder workflow and the
sweep's release backstop mutually safe.
*/
SET lock_timeout = '5s';

CREATE TABLE "public"."whatsapp_notifications"
(
  "createdAt"     TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT NOW(),
  "updatedAt"     TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT NOW(),
  "workspaceId"   BIGINT                   NOT NULL REFERENCES "public"."workspaces" ("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  -- reminder | due_sweep_24h | due_sweep_at_due | due_digest
  "kind"          CHARACTER VARYING(32)    NOT NULL,
  "dedupeKey"     CHARACTER VARYING(191)   NOT NULL,
  -- queued -> sending -> sent | failed | skipped (skipReason recorded).
  "status"        CHARACTER VARYING(16)    NOT NULL DEFAULT 'queued',
  "releaseAt"     TIMESTAMP WITH TIME ZONE NOT NULL,
  -- The send payload (assignee user, template params, language, ...).
  "payload"       JSONB                    NOT NULL,
  "sentWamid"     CHARACTER VARYING(128),
  "attempts"      INTEGER                  NOT NULL DEFAULT 0,
  "lastError"     CHARACTER VARYING(512),
  "skipReason"    CHARACTER VARYING(191),
  "id"            BIGSERIAL,
  PRIMARY KEY ("id")
);

/*
Statement 1 — fire-once: one scheduled notification per dedupe key per
workspace.
*/
SET SESSION statement_timeout = 1200000;
SET SESSION lock_timeout = 3000;
CREATE UNIQUE INDEX CONCURRENTLY "whatsapp_notifications_workspace_dedupe_key_idx"
  ON "public"."whatsapp_notifications" ("workspaceId", "dedupeKey");

/*
Statement 2 — the release scan: due, unclaimed rows.
*/
SET SESSION statement_timeout = 1200000;
SET SESSION lock_timeout = 3000;
CREATE INDEX CONCURRENTLY "whatsapp_notifications_status_release_idx"
  ON "public"."whatsapp_notifications" ("status", "releaseAt");
