import {
  forwardWhatsAppBotEvents,
  type WhatsAppEventForwarderConfig,
  WhatsAppForwardError,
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
 * Forwarding is at-least-once: a crash before the claim leaves the row
 * pending and the next drain delivers it; a crash mid-drain leaves the row
 * CLAIMED, and the claim query reclaims claims older than
 * WHATSAPP_CLAIM_STALE_MS (drains run seconds apart, so a live claim is
 * never stolen). front applies events idempotently, so a duplicate is
 * harmless. Drain drivers: each inbound webhook (post-response), the boot
 * drain, and the periodic drain in api_server (Meta does NOT retry this
 * webhook — the handler always answers 200 once the local INSERT lands, so
 * a periodic driver is what bounds the delivery delay when front is down).
 *
 * Failure taxonomy (the attempts cap punishes DATA problems, not outages):
 * a 4xx from front means front understood but rejected the event — the batch
 * is then forwarded event-by-event so a poison row caps out alone (its
 * batch-mates mark forwarded); network errors and 5xx are infra — the claim
 * is released and `forwardAttempts` is NOT incremented, so a front outage
 * can never permanently skip rows. Rows past WHATSAPP_FORWARD_MAX_ATTEMPTS
 * stay pending but are skipped (visible in lastForwardError, not looped).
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
   * disjoint rows; front is idempotent anyway). Claims older than
   * WHATSAPP_CLAIM_STALE_MS are reclaimed — a crash mid-drain must not
   * strand rows behind a dead process's claim.
   */
  claimPending(limit: number): Promise<PendingWhatsAppEvent[]>;
  /** Mark claimed events forwarded (consumed). */
  markForwarded(ids: number[]): Promise<void>;
  /**
   * Release the claim + record the error (the row stays pending).
   * `countAttempt` is true only when front REJECTED the event (4xx) — infra
   * failures (network, 5xx) release the claim without burning an attempt,
   * so an outage can never push rows past the attempts cap.
   */
  recordForwardError(
    ids: number[],
    error: string,
    opts?: { countAttempt?: boolean }
  ): Promise<void>;
  /** Sweep forwarded rows past the retention window (the drain's hygiene). */
  sweepForwarded(olderThanDays: number): Promise<number>;
}

export const WHATSAPP_FORWARD_MAX_ATTEMPTS = 50;
export const WHATSAPP_FORWARD_BATCH_LIMIT = 100;
// A claim older than this belongs to a dead process: reclaim it. Live drains
// finish in seconds (one bounded POST).
export const WHATSAPP_CLAIM_STALE_MS = 10 * 60_000;
// The periodic drain's cadence (api_server's timer): bounds how long a
// pending event can sit when messaging is quiet (the other drivers are each
// inbound webhook and process boot).
export const WHATSAPP_PERIODIC_DRAIN_INTERVAL_MS = 60_000;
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
    if (err instanceof WhatsAppForwardError && err.status < 500) {
      // front understood the batch but rejected it (schema/shape) — ONE bad
      // event must not cap out its 99 batch-mates: forward event-by-event,
      // keep the good ones, and count attempts ONLY against 4xx rejects
      // (a poison row then skips after MAX_ATTEMPTS, alone).
      await isolateForwardFailure({ store, claimed, config: forwarderConfig });
      return 0;
    }
    // Infra failure (network / 5xx): release the claim WITHOUT burning an
    // attempt — the next drain (webhook, boot, or periodic) retries, and a
    // front outage can never permanently skip rows.
    const message = err instanceof Error ? err.message : String(err);
    logger.error(
      { count: claimed.length, error: message },
      "WhatsApp event forward failed (infra) — rows stay pending, no attempt counted"
    );
    await store.recordForwardError(
      claimed.map((pending) => pending.id),
      message,
      { countAttempt: false }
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

/**
 * The 4xx isolation path: one event-by-event forward over the claimed batch.
 * Good rows mark forwarded; rows front rejects with a 4xx get an attempt
 * counted (the cap is theirs alone); rows failing on INFRA during the
 * isolation release without an attempt.
 */
async function isolateForwardFailure({
  store,
  claimed,
  config,
}: {
  store: WhatsAppEventDurableStore;
  claimed: PendingWhatsAppEvent[];
  config: WhatsAppEventForwarderConfig;
}): Promise<void> {
  let forwarded = 0;
  for (const pending of claimed) {
    try {
      await forwardWhatsAppBotEvents({
        events: [pending.event],
        config,
      });
      await store.markForwarded([pending.id]);
      forwarded++;
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      const data = err instanceof WhatsAppForwardError && err.status < 500;
      logger.error(
        { eventId: pending.event.eventId, error: message, data },
        "WhatsApp event failed individually (batch isolation)"
      );
      await store.recordForwardError([pending.id], message, {
        countAttempt: data,
      });
    }
  }
  logger.info(
    { claimed: claimed.length, forwarded },
    "WhatsApp batch rejected — per-event isolation complete"
  );
}
