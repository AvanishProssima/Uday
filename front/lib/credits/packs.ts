import type { Authenticator } from "@app/lib/auth";
import { createProCreditPurchase } from "@app/lib/credits/committed";
import { PlanModel } from "@app/lib/models/plan";
import {
  type CreditPackDefinition,
  getCreditPackByCode,
} from "@app/lib/plans/credit_packs";
import { PRO_PLAN_30_CODE } from "@app/lib/plans/plan_codes";
import { PRO_PLAN_30_DATA } from "@app/lib/plans/pro_plans";
import { getStripeClient } from "@app/lib/plans/stripe";
import { WorkspaceResource } from "@app/lib/resources/workspace_resource";
import logger from "@app/logger/logger";
import type { Result } from "@app/types/shared/result";
import { Err, Ok } from "@app/types/shared/result";

export type PurchaseCreditPackError =
  | { code: "pack_not_found" }
  | { code: "no_payment_method" }
  | { code: "stripe_error"; message: string };

// The pack plan rows are backend-granted tiers that prod never seeds via
// upsertProPlans — self-seed them on first purchase (the grant-script
// pattern), idempotently.
async function ensurePackPlanRow(pack: CreditPackDefinition) {
  if (pack.planCode === PRO_PLAN_30_CODE) {
    await PlanModel.upsert(PRO_PLAN_30_DATA, { conflictFields: ["code"] });
  }
}

// Get (or create) the workspace's own Stripe customer. The card itself is
// captured by the embedded setup checkout (ticket #256) and promoted to the
// customer's default payment method — one-off invoices charge that default.
export async function ensureStripeCustomerForWorkspace(
  auth: Authenticator
): Promise<Result<string, { code: "stripe_error"; message: string }>> {
  const workspace = auth.getNonNullableWorkspace();

  if (workspace.stripeCustomerId) {
    return new Ok(workspace.stripeCustomerId);
  }

  const stripe = getStripeClient();
  try {
    const customer = await stripe.customers.create({
      name: workspace.name,
      metadata: { workspaceId: workspace.sId },
    });
    const updateResult = await WorkspaceResource.updateStripeCustomerId(
      workspace.id,
      customer.id
    );
    if (updateResult.isErr()) {
      return new Err({
        code: "stripe_error",
        message: "Failed to save Stripe customer for workspace.",
      });
    }
    return new Ok(customer.id);
  } catch (error) {
    logger.error(
      { workspaceId: workspace.sId, error },
      "[CreditPacks] Failed to create Stripe customer"
    );
    return new Err({
      code: "stripe_error",
      message: "Failed to create Stripe customer.",
    });
  }
}

async function customerHasDefaultPaymentMethod(
  stripeCustomerId: string
): Promise<boolean> {
  const stripe = getStripeClient();
  const customer = await stripe.customers.retrieve(stripeCustomerId);
  if (customer.deleted) {
    return false;
  }
  return customer.invoice_settings?.default_payment_method != null;
}

/**
 * Buy a prepaid credit pack: an immediate one-off charge on the workspace's
 * default card. The `invoice.paid` webhook starts the pending credit (the
 * existing invoice-keyed lifecycle) and grants/extends the pack's plan via
 * the shared backend grant — payment first, grant on confirmation, nothing
 * granted unpaid.
 */
export async function purchaseCreditPack({
  auth,
  packCode,
}: {
  auth: Authenticator;
  packCode: string;
}): Promise<
  Result<
    { invoiceId: string; paymentUrl: string | null },
    PurchaseCreditPackError
  >
> {
  const pack = getCreditPackByCode(packCode);
  if (!pack) {
    return new Err({ code: "pack_not_found" });
  }

  const workspace = auth.getNonNullableWorkspace();

  await ensurePackPlanRow(pack);

  const customerResult = await ensureStripeCustomerForWorkspace(auth);
  if (customerResult.isErr()) {
    return new Err(customerResult.error);
  }
  const stripeCustomerId = customerResult.value;

  try {
    if (!(await customerHasDefaultPaymentMethod(stripeCustomerId))) {
      return new Err({ code: "no_payment_method" });
    }
  } catch (error) {
    logger.error(
      { workspaceId: workspace.sId, error },
      "[CreditPacks] Failed to retrieve Stripe customer"
    );
    return new Err({
      code: "stripe_error",
      message: "Failed to look up payment method.",
    });
  }

  const purchaseResult = await createProCreditPurchase({
    auth,
    billingTarget: {
      type: "workspace-customer",
      stripeCustomerId,
      currency: "usd",
    },
    amountMicroUsd: pack.creditMicroUsd,
    boughtByUserId: auth.user()?.id,
    metadata: {
      credit_pack: pack.code,
      pack_plan_code: pack.planCode,
      pack_duration_days: pack.durationDays.toString(),
    },
  });

  if (purchaseResult.isErr()) {
    return new Err({
      code: "stripe_error",
      message: purchaseResult.error.message,
    });
  }

  return new Ok(purchaseResult.value);
}
