import {
  forwardWhatsAppBotEvents,
  type WhatsAppEventForwarderConfig,
} from "@connectors/api/webhooks/whatsapp_bot/forwarder";
import mainLogger from "@connectors/logger/logger";
import type { WhatsAppNormalizedEvent } from "./events";

const logger = mainLogger.child({ module: "whatsapp_bot_durable_sink" });

/**
 * The durable capture + forwarding of normalized WhatsApp webhook events
 * (ticket #460). The Meta webhook handler's request path does exactly ONE
 * thing per event — a local INSERT via the durable store (the same cost
 * class as the Redis dedupe SET already on that path; the fast-200 contract
 * holds). Everything slower — the POST to front, which applies consent
 * revocation (STOP) and Verified Number verification — happens from the
 * whatsapp_bot_events table OFF the request path (the WA-2 review's locked
 * obligation).
 *
 * Forwarding is at-least-once: a crash between the ingest INSERT and the
 * forward leaves the row pending, and the next drain (the post-response
 * hook, or boot) delivers it; front applies events idempotently, so a
 * duplicate is harmless. Failed forwards release the claim and are retried
 * by the next drain — Meta's own webhook retries (up to 7 days) keep new
 * drains flowing while messaging is live. Rows past the attempts cap stay
 * pending but are skipped (visible in lastForwardError, not looped).
 *
 * This module is deliberately DB-FREE (the store is injected): the webhook
 * handler suite runs in the DB-free WhatsApp lane. The Sequelize-backed
 * store lives in durable_sink_db.ts.
 */

/** A claimed pending event ready to forward. */
export interface PendingWhatsAppEvent {
  id: number;
  event: WhatsAppNormalizedEvent;
}

/** The persistence half of the sink — injectable for the DB-free tests. */
export interface WhatsAppEventDurableStore {
  /** Durably record one event (the ingest-side request-path write). */
  record(event: WhatsAppNormalizedEvent): Promise<void>;
  /**
   * Atomically claim up to `limit` pending events (concurrent drains claim
   * disjoint rows; front is idempotent anyway).
   */
  claimPending(limit: number): Promise<PendingWhatsAppEvent[]>;
  /** Mark claimed events forwarded (consumed). */
  markForwarded(ids: number[]): Promise<void>;
  /** Release the claim + record a failed attempt (the row stays pending). */
  recordForwardError(ids: number[], error: string): Promise<void>;
  /** Sweep forwarded rows past the retention window (the drain's hygiene). */
  sweepForwarded(olderThanDays: number): Promise<number>;
}

export const WHATSAPP_FORWARD_MAX_ATTEMPTS = 50;
export const WHATSAPP_FORWARD_BATCH_LIMIT = 100;
// Match the webhook dedupe TTL's rationale: Meta retries for up to 7 days;
// consumed rows are forensics after that.
export const FORWARDED_RETENTION_DAYS = 8;

/**
 * The post-response drain: claim a pending batch, POST it to front
 * (/api/whatsapp/events, bearer auth), mark forwarded on success. Returns
 * the number of events forwarded. Safe to call concurrently — claims are
 * disjoint and front is idempotent.
 */
export async function drainPendingWhatsAppEvents({
  store,
  forwarderConfig,
}: {
  store: WhatsAppEventDurableStore;
  forwarderConfig: WhatsAppEventForwarderConfig;
}): Promise<number> {
  const claimed = await store.claimPending(WHATSAPP_FORWARD_BATCH_LIMIT);
  await store.sweepForwarded(FORWARDED_RETENTION_DAYS);
  if (claimed.length === 0) {
    return 0;
  }

  try {
    await forwardWhatsAppBotEvents({
      events: claimed.map((pending) => pending.event),
      config: forwarderConfig,
    });
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    logger.error(
      { count: claimed.length, error: message },
      "WhatsApp event forward failed — rows stay pending for retry"
    );
    await store.recordForwardError(
      claimed.map((pending) => pending.id),
      message
    );
    return 0;
  }

  await store.markForwarded(claimed.map((pending) => pending.id));
  logger.info(
    { forwarded: claimed.length },
    "WhatsApp events forwarded to front"
  );
  return claimed.length;
}
