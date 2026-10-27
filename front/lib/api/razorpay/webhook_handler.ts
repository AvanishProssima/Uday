import { Authenticator } from "@app/lib/auth";
import { grantCreditPackForPayment } from "@app/lib/credits/pack_grant";
import {
  type RazorpayWebhookEvent,
  razorpayWebhookLogger,
} from "@app/lib/payments/razorpay";
import { CreditResource } from "@app/lib/resources/credit_resource";
import { WorkspaceResource } from "@app/lib/resources/workspace_resource";
import { getStatsDClient } from "@app/lib/utils/statsd";

/**
 * Razorpay webhook business logic (spec #333), extracted from the route
 * (BACK16 — the route keeps transport: raw-body signature verification
 * and JSON parsing). Event semantics mirror the Stripe handler's split:
 *
 * - payment_link.paid     → grant (primary, self-sufficient payload)
 * - payment_link.cancelled→ terminal: delete the pending credit row
 * - payment.failed        → LOG-ONLY: fires per failed ATTEMPT while the
 *                           link stays open for retry (UPI fail → card
 *                           success is the normal Indian flow); treating
 *                           it as terminal would delete the row and lose
 *                           the later payment_link.paid — paid customer,
 *                           no credits.
 * - payment.captured      → log-only backstop (no payment→link
 *                           correlation on a bare payment entity)
 * - refund.processed      → log + operator alert (reversal is manual v1)
 * - chargeback.created    → freeze the credit when the payload lets us
 *                           correlate, else alert loudly
 *
 * Infra failures propagate (the route 5xxs; Razorpay retries) — the
 * domain failures below are typed/loud but never throwing.
 */
export async function processRazorpayWebhookEvent(
  event: RazorpayWebhookEvent
): Promise<void> {
  const log = razorpayWebhookLogger().child({ event: event.event });
  log.info("[Razorpay Webhook] Processing event");

  switch (event.event) {
    case "payment_link.paid": {
      const link = event.payload.payment_link?.entity;
      if (!link) {
        log.error(
          "[Razorpay Webhook] payment_link.paid without a payment_link entity"
        );
        return;
      }
      const resolved = await resolvePackAuthFromNotes(link.notes, {
        paymentLinkId: link.id,
      });
      if (!resolved) {
        return;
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
      return;
    }

    case "payment_link.cancelled": {
      const link = event.payload.payment_link?.entity;
      if (!link) {
        log.error(
          "[Razorpay Webhook] payment_link.cancelled without a payment_link entity"
        );
        return;
      }
      const resolved = await resolvePackAuthFromNotes(link.notes, {
        paymentLinkId: link.id,
      });
      if (!resolved) {
        return;
      }
      await deletePendingCreditRowForLink(resolved.auth, link.id, log);
      return;
    }

    case "payment.failed": {
      // Per-attempt: the link stays open for retry. Log-only by design.
      const payment = event.payload.payment?.entity;
      log.warn(
        { paymentId: payment?.id, error: payment?.error_description },
        "[Razorpay Webhook] Payment attempt failed — link remains retryable, no state change"
      );
      return;
    }

    case "payment.captured": {
      log.info(
        { paymentId: event.payload.payment?.entity.id },
        "[Razorpay Webhook] Payment captured (backstop observation only)"
      );
      return;
    }

    case "refund.processed": {
      getStatsDClient().increment("razorpay.webhook.refund", 1);
      log.error(
        { panic: true, paymentId: event.payload.payment?.entity.id },
        "[Razorpay Webhook] Refund processed — operator review: reverse credits manually if warranted"
      );
      return;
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
            return;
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
      return;
    }

    default:
      log.info("[Razorpay Webhook] Unsubscribed/unknown event — ignored");
  }
}

/**
 * Delete the pending credit row of a dead payment link (cancelled or,
 * from the purchase flow, lazily-expired). A started row is a paid/cancelled
 * race where the payment won — it stays.
 */
export async function deletePendingCreditRowForLink(
  auth: Authenticator,
  linkId: string,
  log: ReturnType<typeof razorpayWebhookLogger>
): Promise<void> {
  const credit = await CreditResource.fetchByInvoiceOrLineItemId(auth, linkId);
  if (!credit) {
    log.info(
      { paymentLinkId: linkId },
      "[Razorpay Webhook] Link has no credit row — nothing to clean"
    );
    return;
  }
  if (credit.startDate != null) {
    log.info(
      { paymentLinkId: linkId },
      "[Razorpay Webhook] Link already granted — leaving the started credit"
    );
    return;
  }
  await credit.delete(auth);
  log.info(
    { paymentLinkId: linkId, creditId: credit.id },
    "[Razorpay Webhook] Deleted the pending credit row of a dead link"
  );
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
