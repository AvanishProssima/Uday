/*
Statement 0 — the send ledger (ticket #461, scope (e); decision #430): one
row per send ACCEPTED by Meta through the WA-1 boundary. Backs the
per-workspace monthly send cap (rows in the current IST month) and carries
per-send delivery truth (status + the delivery receipt's pricing, probe
amendment 6). `dedupeKey` (workspace-unique) makes automated sends
(sweep/digest/assignment) fire once.
*/
SET lock_timeout = '5s';

CREATE TABLE "public"."whatsapp_send_ledgers"
(
  "createdAt"          TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT NOW(),
  "updatedAt"          TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT NOW(),
  "workspaceId"        BIGINT                   NOT NULL REFERENCES "public"."workspaces" ("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  -- Meta's message id from the accepted send (the delivery-receipt key).
  "wamid"              CHARACTER VARYING(128)   NOT NULL,
  -- agent_tool_reminder | agent_tool_document_request | task_assignment |
  -- due_sweep_24h | due_sweep_at_due | due_digest
  "kind"               CHARACTER VARYING(32)    NOT NULL,
  "templateName"       CHARACTER VARYING(64),
  "language"           CHARACTER VARYING(16),
  "bindingId"          BIGINT REFERENCES "public"."whatsapp_phone_bindings" ("id") ON DELETE SET NULL ON UPDATE CASCADE,
  -- Bare digits, no "+" (the stored + comparison form, WA-1 phone.ts).
  "recipientPhone"     CHARACTER VARYING(15)    NOT NULL,
  "dedupeKey"          CHARACTER VARYING(191),
  -- accepted -> sent -> delivered -> read | failed (delivery receipts).
  "status"             CHARACTER VARYING(16)    NOT NULL DEFAULT 'accepted',
  "statusErrorCode"    INTEGER,
  -- Delivery-receipt pricing (billable, pricing model, category).
  "pricingBillable"    BOOLEAN,
  "pricingModel"       CHARACTER VARYING(32),
  "pricingCategory"    CHARACTER VARYING(32),
  "id"                 BIGSERIAL,
  PRIMARY KEY ("id")
);

/*
Statement 1 — the monthly cap counter (workspaceId, createdAt) and the
delivery-receipt correlation (wamid).
*/
SET SESSION statement_timeout = 1200000;
SET SESSION lock_timeout = 3000;
CREATE INDEX CONCURRENTLY "whatsapp_send_ledger_workspace_created_idx"
  ON "public"."whatsapp_send_ledgers" ("workspaceId", "createdAt");

SET SESSION statement_timeout = 1200000;
SET SESSION lock_timeout = 3000;
CREATE INDEX CONCURRENTLY "whatsapp_send_ledger_wamid_idx"
  ON "public"."whatsapp_send_ledgers" ("wamid");

/*
Statement 2 — fire-once for automated sends: a second row with the same
(workspace, dedupeKey) is rejected. Multiple NULL dedupeKeys (explicit
sends) are allowed by Postgres unique-index semantics.
*/
SET SESSION statement_timeout = 1200000;
SET SESSION lock_timeout = 3000;
CREATE UNIQUE INDEX CONCURRENTLY "whatsapp_send_ledger_workspace_dedupe_key_idx"
  ON "public"."whatsapp_send_ledgers" ("workspaceId", "dedupeKey");

/*
Statement 3 — the bindingId foreign key (BACK13): deleting a Phone Binding
(ON DELETE SET NULL) must not scan the ledger.
*/
SET SESSION statement_timeout = 1200000;
SET SESSION lock_timeout = 3000;
CREATE INDEX CONCURRENTLY "whatsapp_send_ledger_binding_idx"
  ON "public"."whatsapp_send_ledgers" ("bindingId");
