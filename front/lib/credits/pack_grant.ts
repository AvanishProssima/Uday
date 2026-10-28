import type { Authenticator } from "@app/lib/auth";
import { getCreditPackByCode } from "@app/lib/plans/credit_packs";
import { CreditResource } from "@app/lib/resources/credit_resource";
import { SubscriptionResource } from "@app/lib/resources/subscription_resource";
import { getStatsDClient } from "@app/lib/utils/statsd";
import logger from "@app/logger/logger";

/**
 * Provider-agnostic grant for a paid prepaid credit pack (spec #333).
 *
 * One payment reference (the credit row's invoiceOrLineItemId — a Stripe
 * invoice id or a Razorpay payment-link id) maps to exactly one grant of
 * the pack's tier. The order is load-bearing: the replay guard MUST run
 * before `credit.start()`, because the start is what sets the guard's
 * marker (startDate). Granting in the other order makes the guard trip on
 * the first delivery and the tier unreachable — the latent bug this
 * extraction corrects from the original inline Stripe block.
 *
 * Never throws on DOMAIN failures: every expected failure is loud in logs
 * and returns a typed outcome. Infra failures (DB down, query errors)
 * propagate deliberately so the calling webhook 5xxs and the provider
 * retries the delivery — retrying until the grant lands beats swallowing a
 * transient failure into a typed outcome + 200 + Poké repair. Consumers
 * should branch on the outcome union exhaustively.
 */
export type PackGrantOutcome =
  | { status: "granted" }
  | { status: "already_granted" }
  | { status: "unknown_pack" }
  | { status: "credit_not_found" }
  | { status: "start_failed"; error: Error }
  | { status: "tier_grant_failed"; error: unknown };

export async function grantCreditPackForPayment({
  auth,
  paymentReference,
  packCode,
}: {
  auth: Authenticator;
  paymentReference: string;
  packCode: string;
}): Promise<PackGrantOutcome> {
  const workspace = auth.getNonNullableWorkspace();
  const log = logger.child({
    workspaceId: workspace.sId,
    paymentReference,
    packCode,
  });

  const pack = getCreditPackByCode(packCode);
  if (!pack) {
    log.error(
      { panic: true },
      "[Pack Grant] Paid pack payment references an unknown pack — no grant; repair via Poké"
    );
    return { status: "unknown_pack" };
  }

  const credit = await CreditResource.fetchByInvoiceOrLineItemId(
    auth,
    paymentReference
  );
  if (!credit) {
    log.error(
      "[Pack Grant] No pending credit row for payment reference — purchase flow and payment diverged"
    );
    return { status: "credit_not_found" };
  }

  // Replay guard: startDate is the one-time processing marker. Once set,
  // any redelivery must not grant again — whatever the workspace's current
  // plan, a later legitimate plan move must not be re-windowed by a replay.
  if (credit.startDate != null) {
    log.info(
      "[Pack Grant] Payment already processed — skipping replayed grant"
    );
    return { status: "already_granted" };
  }

  // Wallet half: the row's amount was fixed at purchase time; the payment
  // confirmation only flips it live. `start` is additionally idempotent at
  // the DB level (conditional on startDate being null).
  const startResult = await credit.start(auth);
  if (startResult.isErr()) {
    // Lost-race disambiguation: the start is a conditional UPDATE, so a
    // concurrent duplicate delivery that also passed the guard loses here
    // with "Credit already started" while the winner grants. If the row is
    // now started, this delivery lost the race — the grant happened, do
    // not double-grant and do not count a false error.
    const afterRace = await CreditResource.fetchByInvoiceOrLineItemId(
      auth,
      paymentReference
    );
    if (afterRace?.startDate != null) {
      log.info(
        "[Pack Grant] Lost the start race to a concurrent delivery — grant already happened"
      );
      return { status: "already_granted" };
    }
    log.error(
      { error: startResult.error, creditId: credit.id },
      "[Pack Grant] Failed to start the pack's credit"
    );
    getStatsDClient().increment("credits.top_up.error", 1, [
      `workspace_id:${workspace.sId}`,
      "type:committed",
      "customer:pro",
    ]);
    return { status: "start_failed", error: startResult.error };
  }

  // Tier half: grant/extend the pack's plan. Failures are loud but
  // non-throwing — the payment is captured and the credit started; a
  // missed tier grant is operator-repairable via Poké without risking
  // webhook-retry loops over the (already idempotent) credit start.
  try {
    await SubscriptionResource.internalGrantOrExtendBackendPlan({
      workspaceId: workspace.sId,
      planCode: pack.planCode,
      durationDays: pack.durationDays,
    });
  } catch (error) {
    log.error(
      { panic: true, error },
      "[Pack Grant] Credit started but tier grant FAILED — repair via Poké"
    );
    return { status: "tier_grant_failed", error };
  }

  getStatsDClient().increment("credits.top_up.success", 1, [
    `workspace_id:${workspace.sId}`,
    "type:committed",
    "customer:pro",
  ]);
  log.info(
    { planCode: pack.planCode, durationDays: pack.durationDays },
    "[Pack Grant] Pack granted: credit started and tier activated"
  );
  return { status: "granted" };
}
