import { apiConfig } from "@connectors/lib/api/config";
import mainLogger from "@connectors/logger/logger";
import { withLogging } from "@connectors/logger/withlogging";
import type { Request, Response } from "express";
import {
  makeRedisWhatsAppEventDedupeStore,
  type WhatsAppEventDedupeStore,
} from "./whatsapp_bot/dedupe";
import {
  drainPendingWhatsAppEvents,
  type WhatsAppEventDurableStore,
} from "./whatsapp_bot/durable_sink";
import {
  normalizeWhatsAppWebhookPayload,
  type WhatsAppNormalizedEvent,
} from "./whatsapp_bot/events";
import { makeWhatsAppEventForwarderConfig } from "./whatsapp_bot/forwarder";
import { isHubSignatureValid } from "./whatsapp_bot/signature";

const logger = mainLogger.child({ connectorType: "whatsapp_bot" });

// The global bodyParser.json verify callback stashes the unparsed bytes here
// (api_server.ts) — the HMAC must run over these exact bytes, never over a
// re-serialized body (key order/whitespace would change the digest).
type WithRawBody = Request & { rawBody?: Buffer };

/** Receives one normalized event on the internal ingestion surface. */
export type WhatsAppEventSink = (event: WhatsAppNormalizedEvent) => void;

export type WhatsAppWebhookDeps = {
  /** Meta app secret (X-Hub-Signature-256 key). Defaults to env config. */
  appSecret?: string;
  /** Verify token for the GET subscription handshake. Defaults to env config. */
  verifyToken?: string;
  dedupeStore?: WhatsAppEventDedupeStore;
  emit?: WhatsAppEventSink;
  /**
   * The durable capture (ticket #460): the default production sink records
   * every normalized event into whatsapp_bot_events (one local INSERT on
   * the fast path) and the post-response drain forwards pending rows to
   * front OFF the request path. Injectable for the DB-free tests.
   */
  durableStore?: WhatsAppEventDurableStore;
};

function firstQueryParam(value: unknown): string | undefined {
  if (typeof value === "string") {
    return value;
  }
  if (Array.isArray(value) && typeof value[0] === "string") {
    return value[0];
  }
  return undefined;
}

/**
 * Meta webhook verification handshake (research.md §6.1): subscribe-mode GET
 * carrying the app's verify token; we must echo `hub.challenge` back.
 * Anything else is a failed handshake (403) — including a missing challenge.
 */
function handleVerificationHandshake(
  req: Request,
  res: Response,
  verifyToken: string
): void {
  // Meta sends dotted keys (`hub.mode`); express does not nest query keys on
  // dots, so the literal bracket access is the correct shape.
  const mode = firstQueryParam(req.query["hub.mode"]);
  const token = firstQueryParam(req.query["hub.verify_token"]);
  const challenge = firstQueryParam(req.query["hub.challenge"]);

  const ok = mode === "subscribe" && token === verifyToken && !!challenge;
  if (ok) {
    res.status(200).send(challenge);
    return;
  }
  logger.warn({ mode }, "WhatsApp webhook handshake rejected");
  res.status(403).end();
}

export function makeWebhookWhatsAppBotAPIHandler(
  deps: WhatsAppWebhookDeps = {}
) {
  return async (req: Request, res: Response): Promise<void> => {
    const verifyToken = deps.verifyToken ?? apiConfig.getWhatsAppVerifyToken();
    const appSecret = deps.appSecret ?? apiConfig.getWhatsAppAppSecret();

    if (req.method === "GET") {
      if (!verifyToken) {
        logger.error(
          "WHATSAPP_VERIFY_TOKEN is not defined — cannot answer the handshake"
        );
        res.status(503).send("WhatsApp webhook is not configured");
        return;
      }
      handleVerificationHandshake(req, res, verifyToken);
      return;
    }

    if (!appSecret) {
      logger.error(
        "WHATSAPP_APP_SECRET is not defined — cannot verify the webhook signature"
      );
      res.status(503).send("WhatsApp webhook is not configured");
      return;
    }

    // Signature first, everything else only for authentic calls (research.md
    // §6.2): HMAC-SHA256 over the raw body with the app secret, timing-safe.
    const signatureHeader = req.headers["x-hub-signature-256"];
    const rawBody = (req as WithRawBody).rawBody;
    if (
      typeof signatureHeader !== "string" ||
      rawBody === undefined ||
      !isHubSignatureValid(appSecret, signatureHeader, rawBody)
    ) {
      logger.warn("WhatsApp webhook rejected: invalid X-Hub-Signature-256");
      res.status(401).end();
      return;
    }

    // Signed call. Normalize + dedupe + durable capture stay on the fast
    // path (one Redis SET + one local INSERT + a log line): Meta requires a
    // quick 200, and later tickets (WA-6) must move any slow work (media
    // fetch, agent runs) off it. The durable capture (#460) is the request
    // path's ONLY persistence, awaited so the post-response drain sees the
    // rows; the forward to front happens after the response.
    const events = normalizeWhatsAppWebhookPayload(req.body);
    const dedupeStore = deps.dedupeStore ?? makeRedisWhatsAppEventDedupeStore();
    const durableStore =
      deps.durableStore ?? (await getDbDurableStoreOrDefault());

    let emittedCount = 0;
    let duplicateCount = 0;
    for (const event of events) {
      if (await markSeenFailingOpen(dedupeStore, event.eventId)) {
        if (deps.emit) {
          deps.emit(event);
        } else {
          // The production sink (ticket #460): durably record the event
          // (one local INSERT — the durable surface the drain forwards
          // from) + the structured log line (the WA-2 observable surface,
          // retained). A record failure must not fail the webhook (Meta
          // already got its events; the log line remains the fallback
          // observation) — logged loudly instead.
          try {
            await durableStore.record(event);
          } catch (err) {
            logger.error(
              { err, eventId: event.eventId },
              "WhatsApp event durable capture failed (log line is the only record)"
            );
          }
          logger.info({ event }, "WhatsApp webhook event");
        }
        emittedCount++;
      } else {
        duplicateCount++;
      }
    }
    logger.info(
      {
        total: events.length,
        emitted: emittedCount,
        duplicates: duplicateCount,
      },
      "WhatsApp webhook ingested"
    );
    res.status(200).send("EVENT_RECEIVED");

    // OFF the request path (the 200 is flushed): drain pending events to
    // front (STOP consent revocation + Verified Number verification ride
    // this). Fire-and-forget — failures keep rows pending for the next
    // drain. Drain drivers: this post-response hook, the boot drain, and
    // the periodic drain in api_server (Meta does NOT retry this webhook —
    // we answer 200 once the local INSERT lands — so the periodic driver is
    // what bounds the delay when front is down). Only the production wiring
    // drains (injected emit/store are test fakes with no forwarder to talk
    // to).
    if (emittedCount > 0 && !deps.emit && !deps.durableStore) {
      const forwarderConfig = makeWhatsAppEventForwarderConfig();
      if (forwarderConfig) {
        setImmediate(() => {
          void drainPendingWhatsAppEvents({
            store: durableStore,
            forwarderConfig,
          }).catch((err) => {
            logger.error(
              { err },
              "WhatsApp event drain failed (rows stay pending)"
            );
          });
        });
      }
    }
  };
}

// Dedupe is an at-least-once guard, not a delivery gate: if Redis is down we
// process anyway (fail open) — losing a real inbound message to a Redis
// outage would be permanent (we already 200 Meta), a duplicate is not.
async function markSeenFailingOpen(
  store: WhatsAppEventDedupeStore,
  eventId: string
): Promise<boolean> {
  try {
    return await store.markSeen(eventId);
  } catch (error) {
    logger.error(
      { error, eventId },
      "WhatsApp webhook dedupe store unavailable — processing anyway"
    );
    return true;
  }
}

/**
 * The production durable store, resolved lazily: a static import of the
 * Sequelize-backed adapter would put the whatsapp_bot_events model (which
 * requires CONNECTORS_DATABASE_URI at module load) into this handler's
 * import graph, and the webhook handler suite runs in the DB-free lane
 * (GEN10: literal specifier, necessity documented).
 */
async function getDbDurableStoreOrDefault(): Promise<WhatsAppEventDurableStore> {
  const { makeDbWhatsAppEventDurableStore } = await import(
    "./whatsapp_bot/durable_sink_db"
  );
  return makeDbWhatsAppEventDurableStore();
}

export const webhookWhatsAppBotAPIHandler = withLogging(
  makeWebhookWhatsAppBotAPIHandler()
);
