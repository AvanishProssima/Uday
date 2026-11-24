import apiConfig from "@app/lib/api/config";
import { applyWhatsAppNormalizedEvent } from "@app/lib/whatsapp/event_processor";
import { parseWhatsAppEventsBatch } from "@app/lib/whatsapp/event_schemas";
import logger from "@app/logger/logger";
import { assertNever } from "@app/types/shared/utils/assert_never";
import { createHono } from "@front-api/lib/hono";
import { apiError, type HandlerResult } from "@front-api/middlewares/utils";

// Mounted at /api/whatsapp/events — the internal ingest route for the
// normalized WhatsApp webhook events (ticket #460). The connectors
// forwarder (WA-2's durable capture + post-response drain) is the only
// caller: bearer-authenticated with the deployment's service-webhook
// shared secret (UDAY_CONNECTORS_WEBHOOKS_SECRET — the same deployment
// secret front already holds for calling connectors' webhooks, reused in
// the other direction; no new env). Every event is applied idempotently —
// the forwarder is at-least-once by design.

export type PostWhatsAppEventsResponseBody = {
  applied: number;
  ignored: number;
};

// Mounted at /api/whatsapp/events.
const app = createHono();

/** @ignoreswagger */
app.get(
  "/",
  async (ctx): HandlerResult<{ success: boolean }> =>
    ctx.json({ success: true })
);

/** @ignoreswagger */
app.post("/", async (ctx): HandlerResult<PostWhatsAppEventsResponseBody> => {
  // Bearer auth is checked here (not via the header validator) so a
  // MISSING header is a 401 — the caller's credential problem — rather
  // than the validator's 400.
  const expected = apiConfig.getConnectorsAPIConfig().webhookSecret;
  const presented = (ctx.req.header("authorization") ?? "").replace(
    /^Bearer /,
    ""
  );
  const authorized =
    expected.length > 0 &&
    presented.length === expected.length &&
    timingSafeEqualStrings(presented, expected);
  if (!authorized) {
    return apiError(ctx, {
      status_code: 401,
      api_error: {
        type: "not_authenticated",
        message: "Invalid or missing bearer secret.",
      },
    });
  }

  let payload: unknown;
  try {
    payload = await ctx.req.json();
  } catch {
    return apiError(ctx, {
      status_code: 400,
      api_error: {
        type: "invalid_request_error",
        message: "Body must be JSON.",
      },
    });
  }
  const events = parseWhatsAppEventsBatch(payload);
  if (!events) {
    return apiError(ctx, {
      status_code: 400,
      api_error: {
        type: "invalid_request_error",
        message: "Body must carry a bounded batch of normalized events.",
      },
    });
  }

  let applied = 0;
  let ignored = 0;
  let chatTurnNotStarted = 0;
  // Sequential on purpose: STOP-before-ping ordering is observable state,
  // batches are bounded (100), and each application is a small indexed
  // write.
  for (const event of events) {
    const outcome = await applyWhatsAppNormalizedEvent({ event });
    switch (outcome.outcome) {
      case "applied":
      case "enqueued":
        // A routed chat turn is handled: the workflow does the rest.
        applied++;
        break;
      case "launch_failed":
        // Counted, not thrown: the rest of the batch is still applied (every
        // application is idempotent) before the 5xx below asks for a retry.
        chatTurnNotStarted++;
        ignored++;
        logger.error(
          { eventId: event.eventId },
          "WhatsApp chat turn could not be started — the batch will be redelivered"
        );
        break;
      case "silent":
        ignored++;
        logger.info(
          { eventId: event.eventId, reason: outcome.reason },
          "WhatsApp inbound not answered (silent)"
        );
        break;
      case "no_connection":
      case "no_binding":
      case "unhandled":
        ignored++;
        logger.info(
          { eventId: event.eventId, outcome: outcome.outcome },
          "WhatsApp event not applied"
        );
        break;
      default:
        assertNever(outcome);
    }
  }

  if (chatTurnNotStarted > 0) {
    // The forwarder reads a 5xx as an infrastructure failure and keeps the
    // rows pending for the next drain (a 4xx would be a data rejection). A
    // chat turn that silently never started is a teammate left unanswered.
    return apiError(ctx, {
      status_code: 503,
      api_error: {
        type: "service_unavailable",
        message: `${chatTurnNotStarted} WhatsApp chat turn(s) could not be started; retry.`,
      },
    });
  }

  return ctx.json({ applied, ignored });
});

// Timing-safe comparison for same-length secret strings (the length gate
// above short-circuits before this runs; the comparison itself must not
// leak the secret byte-by-byte).
function timingSafeEqualStrings(a: string, b: string): boolean {
  if (a.length !== b.length) {
    return false;
  }
  let diff = 0;
  for (let i = 0; i < a.length; i++) {
    diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  }
  return diff === 0;
}

export default app;
