import { Authenticator } from "@app/lib/auth";
import { grantCreditPackForPayment } from "@app/lib/credits/pack_grant";
import {
  razorpayWebhookLogger,
  verifyRazorpayWebhookSignature,
} from "@app/lib/payments/razorpay";
import { CreditResource } from "@app/lib/resources/credit_resource";
import { WorkspaceResource } from "@app/lib/resources/workspace_resource";
import { getStatsDClient } from "@app/lib/utils/statsd";
import { createHono } from "@front-api/lib/hono";
import { apiError, type HandlerResult } from "@front-api/middlewares/utils";

export type GetResponseBody = {
  success: boolean;
  message?: string;
};

// Mounted at /api/razorpay/webhook (spec #333).
//
// Event semantics (the per-attempt trap is load-bearing):
// - payment_link.paid     → grant (primary, self-sufficient: link + payment
//                           entities ride the payload; notes echo the link's)
// - payment_link.cancelled→ terminal: delete the pending credit row
// - payment.failed        → LOG-ONLY: fires per failed ATTEMPT while the
//                           link stays open for retry (UPI fail → card
//                           success is the normal Indian flow); treating it
//                           as terminal would delete the row and lose the
//                           later payment_link.paid — paid customer, no
//                           credits.
// - payment.captured      → log-only backstop (no payment→link correlation
//                           on a bare payment entity; the primary event
//                           already fires on the paid state)
// - refund.processed      → log + operator alert (reversal is manual v1)
// - chargeback.created    → freeze the credit when the payload lets us
//                           correlate, else alert loudly
const app = createHono();

/** @ignoreswagger */
app.get(
  "/",
  async (ctx): HandlerResult<GetResponseBody> => ctx.json({ success: true })
);

interface RazorpayWebhookEvent {
  event: string;
  payload: {
    payment_link?: { entity: RazorpayWebhookPaymentLink };
    payment?: { entity: RazorpayWebhookPayment };
  };
}

interface RazorpayWebhookPaymentLink {
  id: string;
  status: string;
  reference_id: string | null;
  notes: Record<string, string>;
}

interface RazorpayWebhookPayment {
  id: string;
  status: string;
  error_description?: string | null;
  // Link-based payments usually carry the link id; not contractually
  // guaranteed — correlation is best-effort (see chargeback).
  payment_link_id?: string | null;
  notes?: Record<string, string>;
}

async function resolvePackAuthFromNotes(
  notes: Record<string, string> | undefined,
  context: Record<string, unknown>
): Promise<{ auth: Authenticator; packCode: string } | null> {
  const log = razorpayWebhookLogger().child(context);
  const workspaceId = notes?.workspace_id;
  const packCode = notes?.credit_pack;
  if (!workspaceId || !packCode) {
    log.error(
      "[Razorpay Webhook] Payment link event missing routing notes (workspace_id/credit_pack) — not from the pack purchase flow"
    );
    return null;
  }
  const workspace = await WorkspaceResource.fetchById(workspaceId);
  if (!workspace) {
    log.error(
      { workspaceId },
      "[Razorpay Webhook] Routing notes reference an unknown workspace"
    );
    return null;
  }
  const auth = await Authenticator.internalAdminForWorkspace(workspaceId);
  return { auth, packCode };
}

app.post("/", async (ctx): HandlerResult<GetResponseBody> => {
  const log = razorpayWebhookLogger().child({
    eventId: ctx.req.header("x-razorpay-event-id") ?? null,
  });

  // HMAC-SHA256 over the RAW body — do not parse before verifying.
  const rawBody = Buffer.from(await ctx.req.arrayBuffer());
  const signature = ctx.req.header("x-razorpay-signature") ?? "";
  if (!verifyRazorpayWebhookSignature(rawBody, signature)) {
    log.error(
      { signaturePresent: signature.length > 0 },
      "[Razorpay Webhook] Signature verification failed"
    );
    return apiError(ctx, {
      status_code: 403,
      api_error: {
        type: "internal_server_error",
        message:
          "Invalid Razorpay Webhook event, the signature may not be valid.",
      },
    });
  }

  let event: RazorpayWebhookEvent;
  try {
    event = JSON.parse(rawBody.toString("utf8")) as RazorpayWebhookEvent;
  } catch (error) {
    log.error({ error }, "[Razorpay Webhook] Malformed JSON body");
    return apiError(ctx, {
      status_code: 400,
      api_error: {
        type: "internal_server_error",
        message: "Malformed Razorpay Webhook event.",
      },
    });
  }

  log.info({ event: event.event }, "[Razorpay Webhook] Received event");

  switch (event.event) {
    case "payment_link.paid": {
      const link = event.payload.payment_link?.entity;
      if (!link) {
        log.error(
          "[Razorpay Webhook] payment_link.paid without a payment_link entity"
        );
        break;
      }
      const resolved = await resolvePackAuthFromNotes(link.notes, {
        paymentLinkId: link.id,
      });
      if (!resolved) {
        break;
      }
      // Deliberately no legacy-free-plan guard: fresh workspaces are the
      // primary pack customer (the Stripe-side guard was a latent bug).
      const outcome = await grantCreditPackForPayment({
        auth: resolved.auth,
        paymentReference: link.id,
        packCode: resolved.packCode,
      });
      log.info(
        { paymentLinkId: link.id, outcome: outcome.status },
        "[Razorpay Webhook] Pack grant processed"
      );
      break;
    }

    case "payment_link.cancelled": {
      const link = event.payload.payment_link?.entity;
      if (!link) {
        log.error(
          "[Razorpay Webhook] payment_link.cancelled without a payment_link entity"
        );
        break;
      }
      const resolved = await resolvePackAuthFromNotes(link.notes, {
        paymentLinkId: link.id,
      });
      if (!resolved) {
        break;
      }
      const credit = await CreditResource.fetchByInvoiceOrLineItemId(
        resolved.auth,
        link.id
      );
      if (!credit) {
        log.info(
          { paymentLinkId: link.id },
          "[Razorpay Webhook] Cancelled link has no credit row — nothing to clean"
        );
        break;
      }
      if (credit.startDate != null) {
        // A paid/cancelled race: the payment won and the grant happened.
        log.info(
          { paymentLinkId: link.id },
          "[Razorpay Webhook] Cancelled link already granted — leaving the started credit"
        );
        break;
      }
      await credit.delete(resolved.auth);
      log.info(
        { paymentLinkId: link.id, creditId: credit.id },
        "[Razorpay Webhook] Deleted the pending credit row of a cancelled link"
      );
      break;
    }

    case "payment.failed": {
      // Per-attempt: the link stays open for retry. Log-only by design.
      const payment = event.payload.payment?.entity;
      log.warn(
        {
          paymentId: payment?.id,
          error: payment?.error_description,
        },
        "[Razorpay Webhook] Payment attempt failed — link remains retryable, no state change"
      );
      break;
    }

    case "payment.captured": {
      // Log-only backstop: payment_link.paid is the grant trigger.
      log.info(
        { paymentId: event.payload.payment?.entity.id },
        "[Razorpay Webhook] Payment captured (backstop observation only)"
      );
      break;
    }

    case "refund.processed": {
      getStatsDClient().increment("razorpay.webhook.refund", 1);
      log.error(
        { panic: true, paymentId: event.payload.payment?.entity.id },
        "[Razorpay Webhook] Refund processed — operator review: reverse credits manually if warranted"
      );
      break;
    }

    case "chargeback.created": {
      const payment = event.payload.payment?.entity;
      const linkId = payment?.payment_link_id ?? null;
      const workspaceId = payment?.notes?.workspace_id ?? null;
      if (linkId && workspaceId) {
        const workspace = await WorkspaceResource.fetchById(workspaceId);
        if (workspace) {
          const auth =
            await Authenticator.internalAdminForWorkspace(workspaceId);
          const credit = await CreditResource.fetchByInvoiceOrLineItemId(
            auth,
            linkId
          );
          if (credit) {
            const result = await credit.freeze(auth);
            log.error(
              { panic: true, paymentId: payment?.id, paymentLinkId: linkId },
              result.isErr()
                ? "[Razorpay Webhook] Chargeback: freeze FAILED — operator action required"
                : "[Razorpay Webhook] Chargeback: credit frozen"
            );
            break;
          }
        }
      }
      getStatsDClient().increment(
        "razorpay.webhook.chargeback_uncorrelated",
        1
      );
      log.error(
        { panic: true, paymentId: payment?.id },
        "[Razorpay Webhook] Chargeback without correlatable payment→link routing — operator action required"
      );
      break;
    }

    default:
      log.info(
        { event: event.event },
        "[Razorpay Webhook] Unsubscribed/unknown event — ignored"
      );
  }

  return ctx.json({ success: true });
});

export default app;
