import { apiConfig } from "@connectors/lib/api/config";
import mainLogger from "@connectors/logger/logger";
import type { WhatsAppNormalizedEvent } from "./events";

const logger = mainLogger.child({ module: "whatsapp_bot_forwarder" });

/**
 * The connectors → front event forwarding leg (ticket #460): POSTs a batch
 * of normalized WhatsApp webhook events to front's internal ingest route
 * (`/api/whatsapp/events`), bearer-authenticated with the deployment's
 * service-webhook shared secret (UDAY_CONNECTORS_WEBHOOKS_SECRET — both
 * services already hold it: front uses it to call connectors' webhooks,
 * this is the same deployment secret in the other direction; no new env).
 *
 * front parses the batch with zod (the mirrored contract in
 * front/lib/whatsapp/event_schemas.ts) and applies each event idempotently
 * (STOP → consent revocation; delivered → Verified Number). A non-2xx or a
 * network failure throws — the durable sink keeps the rows pending and the
 * next drain retries.
 */

export interface WhatsAppEventForwarderConfig {
  /** The front API base URL (apiConfig.getUdayFrontAPIUrl()). */
  frontApiUrl: string;
  /** The deployment's service-webhook shared secret. */
  secret: string;
  fetchImpl?: typeof fetch;
}

export function makeWhatsAppEventForwarderConfig(): WhatsAppEventForwarderConfig | null {
  let frontApiUrl: string;
  try {
    frontApiUrl = apiConfig.getUdayFrontAPIUrl();
  } catch {
    // UDAY_FRONT_API unset — the forward leg cannot run (this deployment
    // does not talk to front); the durable rows simply stay pending.
    return null;
  }
  const secret = apiConfig.getUdayConnectorsWebhooksSecret();
  if (!secret) {
    return null;
  }
  return { frontApiUrl: frontApiUrl.replace(/\/$/, ""), secret };
}

export async function forwardWhatsAppBotEvents({
  events,
  config,
}: {
  events: WhatsAppNormalizedEvent[];
  config: WhatsAppEventForwarderConfig;
}): Promise<void> {
  const doFetch = config.fetchImpl ?? fetch;
  const response = await doFetch(`${config.frontApiUrl}/api/whatsapp/events`, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${config.secret}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({ events }),
  });
  if (!response.ok) {
    const body = await response.text().catch(() => "");
    throw new Error(
      `front /api/whatsapp/events answered ${response.status}: ${body.slice(0, 200)}`
    );
  }
  logger.debug(
    { forwarded: events.length },
    "WhatsApp event batch forwarded to front"
  );
}
