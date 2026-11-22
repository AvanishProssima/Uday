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
 * (STOP → consent revocation; delivered → Verified Number). A non-2xx throws
 * a {@link WhatsAppForwardError} carrying the status (the durable sink's
 * failure taxonomy keys on it: 4xx = data problem, 5xx/network = infra); a
 * network failure throws too — the durable sink keeps the rows pending and
 * the next drain retries.
 */

export interface WhatsAppEventForwarderConfig {
  /** The front API base URL (apiConfig.getUdayFrontAPIUrl()). */
  frontApiUrl: string;
  /** The deployment's service-webhook shared secret. */
  secret: string;
  fetchImpl?: typeof fetch;
}

/**
 * front answered non-2xx: `status` carries the HTTP code so the durable sink
 * can tell a data rejection (4xx — count the attempt, isolate the batch)
 * from an infra failure (5xx — release the claim, no attempt counted).
 */
export class WhatsAppForwardError extends Error {
  constructor(
    readonly status: number,
    message: string
  ) {
    super(message);
    this.name = "WhatsAppForwardError";
  }
}

/**
 * Resolves the forward leg's configuration, or null when this deployment
 * cannot talk to front. NEVER throws: both env reads are guarded
 * (EnvironmentConfig.getEnvVariable throws on a missing env — an unguarded
 * read here would turn "rows stay pending" into a crash at boot / an
 * unhandled error on every webhook).
 */
export function makeWhatsAppEventForwarderConfig(): WhatsAppEventForwarderConfig | null {
  let frontApiUrl: string;
  try {
    frontApiUrl = apiConfig.getUdayFrontAPIUrl();
  } catch {
    // UDAY_FRONT_API unset — the forward leg cannot run (this deployment
    // does not talk to front); the durable rows simply stay pending.
    return null;
  }
  let secret: string;
  try {
    secret = apiConfig.getUdayConnectorsWebhooksSecret();
  } catch {
    // UDAY_CONNECTORS_WEBHOOKS_SECRET unset — same posture: the drain
    // cannot authenticate to front; rows stay pending, no crash.
    return null;
  }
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
    throw new WhatsAppForwardError(
      response.status,
      `front /api/whatsapp/events answered ${response.status}: ${body.slice(0, 200)}`
    );
  }
  logger.debug(
    { forwarded: events.length },
    "WhatsApp event batch forwarded to front"
  );
}
