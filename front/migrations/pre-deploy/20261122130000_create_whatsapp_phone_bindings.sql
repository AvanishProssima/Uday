/*
Statement 0 — the Phone Binding table (ticket #460; CONTEXT.md "Phone
Binding"): a teammate's phone number tied to their user within one
workspace, entered by the workspace admin. Consent state + source, the
per-user toggle, STOP membership (stoppedAt), Verified Number state
(verifiedAt) and the failed-delivery flag all live on this row.
*/
SET lock_timeout = '5s';

CREATE TABLE "public"."whatsapp_phone_bindings"
(
  "createdAt"             TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT NOW(),
  "updatedAt"             TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT NOW(),
  "workspaceId"           BIGINT                   NOT NULL REFERENCES "public"."workspaces" ("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  "userId"                BIGINT                   NOT NULL REFERENCES "public"."users" ("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  -- Bare digits, no "+" (the stored + comparison form, WA-1 phone.ts).
  "phone"                 CHARACTER VARYING(15)    NOT NULL,
  "consentState"          CHARACTER VARYING(16)    NOT NULL DEFAULT 'pending',
  "consentSource"         CHARACTER VARYING(32),
  "consentUpdatedAt"      TIMESTAMP WITH TIME ZONE,
  "whatsappEnabled"       BOOLEAN                  NOT NULL DEFAULT FALSE,
  "verifiedAt"            TIMESTAMP WITH TIME ZONE,
  "stoppedAt"             TIMESTAMP WITH TIME ZONE,
  "lastDeliveryErrorCode" INTEGER,
  "lastDeliveryErrorMessage" CHARACTER VARYING(512),
  "lastDeliveryErrorAt"   TIMESTAMP WITH TIME ZONE,
  -- Meta BSUID observed on status/message events (probe amendment 5).
  "waBsuid"               CHARACTER VARYING(64),
  "deletedAt"             TIMESTAMP WITH TIME ZONE,
  "id"                    BIGSERIAL,
  PRIMARY KEY ("id")
);

/*
Statement 1 — a number binds at most once per workspace (BACK13: the FK is
this index) — the duplicates-rejected rule the admin surface enforces.
*/
SET SESSION statement_timeout = 1200000;
SET SESSION lock_timeout = 3000;
CREATE UNIQUE INDEX CONCURRENTLY "whatsapp_phone_bindings_workspace_phone_live_idx"
  ON "public"."whatsapp_phone_bindings" ("workspaceId", "phone")
  WHERE "deletedAt" IS NULL;

/*
Statement 2 — one binding per user per workspace (BACK13): a teammate has
one WhatsApp number.
*/
SET SESSION statement_timeout = 1200000;
SET SESSION lock_timeout = 3000;
CREATE UNIQUE INDEX CONCURRENTLY "whatsapp_phone_bindings_workspace_user_live_idx"
  ON "public"."whatsapp_phone_bindings" ("workspaceId", "userId")
  WHERE "deletedAt" IS NULL;

/*
Statement 3 — inbound-event binding lookup (waId -> binding, workspace-
scoped via the connection's phone_number_id resolution).
*/
SET SESSION statement_timeout = 1200000;
SET SESSION lock_timeout = 3000;
CREATE INDEX CONCURRENTLY "whatsapp_phone_bindings_phone_idx"
  ON "public"."whatsapp_phone_bindings" ("phone");
