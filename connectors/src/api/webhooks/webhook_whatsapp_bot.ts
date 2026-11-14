import { apiConfig } from "@connectors/lib/api/config";
import mainLogger from "@connectors/logger/logger";
import { withLogging } from "@connectors/logger/withlogging";
import type { Request, Response } from "express";

import {
  makeRedisWhatsAppEventDedupeStore,
  type WhatsAppEventDedupeStore,
} from "./whatsapp_bot/dedupe";
import {
  normalizeWhatsAppWebhookPayload,
  type WhatsAppNormalizedEvent,
} from "./whatsapp_bot/events";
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

    // Signed call. Normalize + dedupe + emit stay on the fast path (single
    // Redis SET + a log line): Meta requires a quick 200, and later tickets
    // (WA-6) must move any slow work (media fetch, agent runs) off it.
    const events = normalizeWhatsAppWebhookPayload(req.body);
    const dedupeStore = deps.dedupeStore ?? makeRedisWhatsAppEventDedupeStore();
    const emit = deps.emit ?? defaultEmit;

    let emittedCount = 0;
    let duplicateCount = 0;
    for (const event of events) {
      if (await markSeenFailingOpen(dedupeStore, event.eventId)) {
        emit(event);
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
  };
}

function defaultEmit(event: WhatsAppNormalizedEvent): void {
  // The WA-2 observable surface: structured, greppable event records. Later
  // tickets replace this sink with routing/queueing (ticket #458 scope fence).
  logger.info({ event }, "WhatsApp webhook event");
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

export const webhookWhatsAppBotAPIHandler = withLogging(
  makeWebhookWhatsAppBotAPIHandler()
);
