import { deletePendingCreditRowForLink } from "@app/lib/api/razorpay/webhook_handler";
import type { Authenticator } from "@app/lib/auth";
import { hasFeatureFlag } from "@app/lib/auth";
import { PlanModel } from "@app/lib/models/plan";
import {
  createRazorpayPaymentLink,
  fetchRazorpayPaymentLink,
  RazorpayApiError,
} from "@app/lib/payments/razorpay";
import {
  type CreditPackDefinition,
  getCreditPackByCode,
} from "@app/lib/plans/credit_packs";
import { PRO_PLAN_30_CODE } from "@app/lib/plans/plan_codes";
import { PRO_PLAN_30_DATA } from "@app/lib/plans/pro_plans";
import { CreditResource } from "@app/lib/resources/credit_resource";
import logger from "@app/logger/logger";
import type { Result } from "@app/types/shared/result";
import { Err, Ok } from "@app/types/shared/result";

export type PurchaseCreditPackError =
  | { code: "pack_not_found" }
  | { code: "payments_disabled" }
  | { code: "payment_error"; message: string };

// The pack plan rows are backend-granted tiers that prod never seeds via
// upsertProPlans — self-seed them on first purchase (the grant-script
// pattern), idempotently.
async function ensurePackPlanRow(pack: CreditPackDefinition) {
  if (pack.planCode === PRO_PLAN_30_CODE) {
    await PlanModel.upsert(PRO_PLAN_30_DATA, { conflictFields: ["code"] });
  }
}

// Razorpay reference_id: unique per link, ≤40 chars, alphanumeric only
// (the docs describe an alphanumeric charset — no ':' separators), no PII.
// Construction note (spec #333 decision 7 amendment): the row id cannot
// ride the reference — links are created BEFORE their credit rows
// (link-before-row ordering). Uniqueness is time-anchored instead:
// same-millisecond collisions need the 36^6 random suffix to collide.
function packPaymentReferenceId(
  workspaceSId: string,
  packCode: string
): string {
  return `${workspaceSId}-${packCode}-${Date.now().toString(36)}${Math.random()
    .toString(36)
    .slice(2, 8)}`;
}

// Default payment-link validity: long enough for a buyer to fetch their
// OTP/UPI app, short enough that abandoned purchases self-clean.
const PACK_LINK_VALIDITY_MS = 24 * 60 * 60 * 1000;

/**
 * Lazily enforce link expiry (spec #333 decision 12): an abandoned link
 * fires no webhook, so the next purchase sweeps this workspace's pending
 * Razorpay-keyed rows and deletes the ones whose links are dead
 * (expired/cancelled/never-created). Never throws — cleanup is best-effort
 * and pending rows never block a new purchase.
 */
export async function cleanupDeadPackLinks(auth: Authenticator): Promise<void> {
  const workspace = auth.getNonNullableWorkspace();
  const pending = await CreditResource.listPendingCommitted(auth);
  const log = logger.child({ workspaceId: workspace.sId });
  for (const credit of pending) {
    const linkId = credit.invoiceOrLineItemId;
    if (!linkId?.startsWith("plink_")) {
      continue;
    }
    try {
      const link = await fetchRazorpayPaymentLink(linkId);
      if (link.status === "expired" || link.status === "cancelled") {
        await deletePendingCreditRowForLink(auth, linkId, log);
      }
    } catch (error) {
      if (error instanceof RazorpayApiError && error.status === 404) {
        // The link was never created (purchase failed post-row) or was
        // purged: the row is an orphan.
        await deletePendingCreditRowForLink(auth, linkId, log);
        continue;
      }
      log.warn(
        { linkId, error },
        "[CreditPacks] Link status check failed during lazy cleanup — skipping"
      );
    }
  }
}

/**
 * Buy a prepaid credit pack (Razorpay rail, spec #333): create a hosted
 * INR payment link and a pending credit row keyed by the link id. The
 * signed `payment_link.paid` webhook grants wallet + tier through the
 * shared pack-grant module — payment first, grant on confirmation, nothing
 * granted unpaid. No card-on-file: one-off purchases, never re-billed.
 *
 * Gated by the `prepaid_packs_razorpay` workspace feature flag (default
 * OFF until Razorpay keys are live).
 */
export async function purchaseCreditPack({
  auth,
  packCode,
}: {
  auth: Authenticator;
  packCode: string;
}): Promise<
  Result<{ paymentId: string; paymentUrl: string }, PurchaseCreditPackError>
> {
  const pack = getCreditPackByCode(packCode);
  if (!pack) {
    return new Err({ code: "pack_not_found" });
  }
  if (!(await hasFeatureFlag(auth, "prepaid_packs_razorpay"))) {
    return new Err({ code: "payments_disabled" });
  }

  const workspace = auth.getNonNullableWorkspace();
  const log = logger.child({ workspaceId: workspace.sId, packCode });

  await ensurePackPlanRow(pack);
  await cleanupDeadPackLinks(auth);

  const expireBy = new Date(Date.now() + PACK_LINK_VALIDITY_MS);
  let link;
  try {
    link = await createRazorpayPaymentLink({
      amount: pack.amountInrPaise,
      currency: "INR",
      description: `${pack.name}: ${pack.description}`,
      referenceId: packPaymentReferenceId(workspace.sId, pack.code),
      expireBy,
      notes: {
        workspace_id: workspace.sId,
        credit_pack: pack.code,
        pack_plan_code: pack.planCode,
        pack_duration_days: pack.durationDays.toString(),
      },
    });
  } catch (error) {
    log.error(
      { error },
      "[CreditPacks] Failed to create Razorpay payment link"
    );
    return new Err({
      code: "payment_error",
      message: "Failed to create the payment link.",
    });
  }

  // Row after link: the plink id keys the row, and an unpaid link with no
  // row is harmless (payment_link.paid cannot arrive without payment; the
  // lazy sweep removes rows whose links were never completed).
  try {
    await CreditResource.makeNew(auth, {
      type: "committed",
      initialAmountMicroUsd: pack.creditMicroUsd,
      consumedAmountMicroUsd: 0,
      invoiceOrLineItemId: link.id,
      boughtByUserId: auth.user()?.id,
    });
  } catch (error) {
    log.error(
      { error, paymentLinkId: link.id },
      "[CreditPacks] Payment link created but the pending credit row FAILED — buyer must not pay this link"
    );
    return new Err({
      code: "payment_error",
      message: "Failed to record the purchase.",
    });
  }

  log.info(
    { paymentLinkId: link.id, amountInrPaise: pack.amountInrPaise },
    "[CreditPacks] Payment link created for pack purchase"
  );
  return new Ok({ paymentId: link.id, paymentUrl: link.short_url });
}
