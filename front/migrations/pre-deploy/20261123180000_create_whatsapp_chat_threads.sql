/*
Statement 0 — the two-way chat thread (ticket #462): ONE row per sender, the
conversation cache of WhatsApp two-way chat (sender -> conversation, the
Slack thread-cache precedent). It carries the 24h free-form window anchor
(the sender's last inbound, from Meta's message timestamp), the conversation
+ agent the WhatsApp Agent answers in, and the Re-opener streak (at most one
per 24h, stopping after a fixed number of attempts; reset by every new
inbound).
*/
SET lock_timeout = '5s';

CREATE TABLE "public"."whatsapp_chat_threads"
(
  "createdAt"          TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT NOW(),
  "updatedAt"          TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT NOW(),
  "workspaceId"        BIGINT                   NOT NULL REFERENCES "public"."workspaces" ("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  -- The sender's Phone Binding: one thread per binding.
  "bindingId"          BIGINT                   NOT NULL REFERENCES "public"."whatsapp_phone_bindings" ("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  -- The sender (the binding's user), carried so a turn addresses them directly.
  "userId"             BIGINT                   NOT NULL REFERENCES "public"."users" ("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  -- The conversation the WhatsApp Agent answers in.
  "conversationId"     BIGINT                   NOT NULL REFERENCES "public"."conversations" ("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  -- The agent (sId) the conversation was started with. No foreign key on
  -- purpose: an agent sId survives new versions, and a deleted designation
  -- must fall through at resolution time, not block the delete.
  "agentConfigurationId" CHARACTER VARYING(255) NOT NULL,
  -- The sender's last inbound (Meta's timestamp) — the 24h window anchor.
  "lastInboundAt"      TIMESTAMP WITH TIME ZONE NOT NULL,
  "lastInboundWamid"   CHARACTER VARYING(128)   NOT NULL,
  -- Re-openers claimed since the sender's last inbound.
  "reopenerCount"      INTEGER                  NOT NULL DEFAULT 0,
  "lastReopenerAt"     TIMESTAMP WITH TIME ZONE,
  "id"                 BIGSERIAL,
  PRIMARY KEY ("id")
);

/*
Statement 1 — one thread per sender per workspace (BACK13: the bindingId
foreign key is this index) — the conversation-cache key.
*/
SET SESSION statement_timeout = 1200000;
SET SESSION lock_timeout = 3000;
CREATE UNIQUE INDEX CONCURRENTLY "whatsapp_chat_threads_workspace_binding_idx"
  ON "public"."whatsapp_chat_threads" ("workspaceId", "bindingId");

/*
Statement 2 — the conversationId foreign key (BACK13): deleting a
conversation must not scan the table.
*/
SET SESSION statement_timeout = 1200000;
SET SESSION lock_timeout = 3000;
CREATE INDEX CONCURRENTLY "whatsapp_chat_threads_conversation_idx"
  ON "public"."whatsapp_chat_threads" ("conversationId");

/*
Statement 3 — the userId foreign key (BACK13): deleting a user must not scan
the table.
*/
SET SESSION statement_timeout = 1200000;
SET SESSION lock_timeout = 3000;
CREATE INDEX CONCURRENTLY "whatsapp_chat_threads_user_idx"
  ON "public"."whatsapp_chat_threads" ("userId");
