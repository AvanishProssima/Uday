/*
Statement 0 — the durable capture of normalized WhatsApp webhook events
(ticket #460): the Meta webhook handler writes one local INSERT per event
(the only request-path work — the fast-200 contract holds); the
post-response drain forwards pending rows to front (/api/whatsapp/events)
and marks them consumed. Front applies idempotently, so at-least-once
forwarding is safe. Forwarded rows are swept after 8 days (webhook retries
run up to 7).
*/
SET lock_timeout = '5s';

CREATE TABLE "public"."whatsapp_bot_events"
(
  "createdAt"         TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT NOW(),
  "updatedAt"         TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT NOW(),
  -- The normalized event's dedupe key (wamid | wamid:status:timestamp).
  "eventId"           CHARACTER VARYING(255)   NOT NULL,
  -- "message" | "status".
  "kind"              CHARACTER VARYING(16)    NOT NULL,
  -- The normalized event verbatim (the JSON front parses + applies).
  "payload"           JSONB                    NOT NULL,
  -- Claim marker for an in-flight drain (cleared on forward failure).
  "claimedAt"         TIMESTAMP WITH TIME ZONE,
  -- Set when the event was forwarded to front (consumed).
  "forwardedAt"       TIMESTAMP WITH TIME ZONE,
  "forwardAttempts"   INTEGER                  NOT NULL DEFAULT 0,
  "lastForwardError"  CHARACTER VARYING(512),
  "id"                BIGSERIAL,
  PRIMARY KEY ("id")
);

/*
Statement 1 — event-id uniqueness (the dedupe upstream of the Redis
fail-open guard: a row exists exactly once per Meta event id).
*/
SET SESSION statement_timeout = 1200000;
SET SESSION lock_timeout = 3000;
CREATE UNIQUE INDEX CONCURRENTLY "whatsapp_bot_events_event_id_idx"
  ON "public"."whatsapp_bot_events" ("eventId");

/*
Statement 2 — the drain's claim query: pending rows oldest-first.
*/
SET SESSION statement_timeout = 1200000;
SET SESSION lock_timeout = 3000;
CREATE INDEX CONCURRENTLY "whatsapp_bot_events_pending_idx"
  ON "public"."whatsapp_bot_events" ("id")
  WHERE "forwardedAt" IS NULL AND "claimedAt" IS NULL;
