import type { Authenticator } from "@app/lib/auth";
import { grantCreditPackForPayment } from "@app/lib/credits/pack_grant";
import { CREDIT_PACKS } from "@app/lib/plans/credit_packs";
import { CreditResource } from "@app/lib/resources/credit_resource";
import { SubscriptionResource } from "@app/lib/resources/subscription_resource";
import { createResourceTest } from "@app/tests/utils/generic_resource_tests";
import { Err } from "@app/types/shared/result";
import { beforeEach, describe, expect, it, vi } from "vitest";

describe("grantCreditPackForPayment", () => {
  let auth: Authenticator;
  const pack = CREDIT_PACKS[0];
  let grantSpy: ReturnType<typeof vi.spyOn>;

  beforeEach(async () => {
    vi.restoreAllMocks();
    grantSpy = vi
      .spyOn(SubscriptionResource, "internalGrantOrExtendBackendPlan")
      .mockResolvedValue(undefined as unknown as SubscriptionResource);
    const { authenticator } = await createResourceTest({ role: "admin" });
    auth = authenticator;
  });

  it("grants a fresh purchase: starts the credit and grants the pack tier", async () => {
    const reference = "plink_fresh_1";
    await CreditResource.makeNew(auth, {
      type: "committed",
      initialAmountMicroUsd: pack.creditMicroUsd,
      consumedAmountMicroUsd: 0,
      invoiceOrLineItemId: reference,
    });

    const outcome = await grantCreditPackForPayment({
      auth,
      paymentReference: reference,
      packCode: pack.code,
    });

    expect(outcome.status).toBe("granted");
    const credits = await CreditResource.listAll(auth);
    expect(credits[0].startDate).not.toBeNull();
    expect(grantSpy).toHaveBeenCalledWith({
      workspaceId: auth.getNonNullableWorkspace().sId,
      planCode: pack.planCode,
      durationDays: pack.durationDays,
    });
  });

  it("skips a replayed payment without re-granting (guard runs before the wallet start)", async () => {
    const reference = "plink_replay_1";
    const credit = await CreditResource.makeNew(auth, {
      type: "committed",
      initialAmountMicroUsd: pack.creditMicroUsd,
      consumedAmountMicroUsd: 0,
      invoiceOrLineItemId: reference,
    });
    await credit.start(auth);

    const outcome = await grantCreditPackForPayment({
      auth,
      paymentReference: reference,
      packCode: pack.code,
    });

    expect(outcome.status).toBe("already_granted");
    expect(grantSpy).not.toHaveBeenCalled();
  });

  it("fails loudly on an unknown pack code without touching state", async () => {
    const outcome = await grantCreditPackForPayment({
      auth,
      paymentReference: "plink_unknown_pack",
      packCode: "NOT_A_PACK",
    });

    expect(outcome.status).toBe("unknown_pack");
    expect(grantSpy).not.toHaveBeenCalled();
  });

  it("reports a missing credit row without throwing", async () => {
    const outcome = await grantCreditPackForPayment({
      auth,
      paymentReference: "plink_no_row",
      packCode: pack.code,
    });

    expect(outcome.status).toBe("credit_not_found");
    expect(grantSpy).not.toHaveBeenCalled();
  });

  it("does not grant the tier when the credit start fails", async () => {
    const startErr = new Error("Credit already started");
    const fetchSpy = vi
      .spyOn(CreditResource, "fetchByInvoiceOrLineItemId")
      .mockResolvedValue({
        id: 123,
        startDate: null,
        start: vi.fn().mockResolvedValue(new Err(startErr)),
      } as never);

    const outcome = await grantCreditPackForPayment({
      auth,
      paymentReference: "plink_start_fail",
      packCode: pack.code,
    });

    expect(outcome.status).toBe("start_failed");
    expect(grantSpy).not.toHaveBeenCalled();
    fetchSpy.mockRestore();
  });

  it("keeps the started wallet and never throws when the tier grant fails", async () => {
    grantSpy.mockRejectedValueOnce(new Error("plan row missing"));
    const reference = "plink_tier_fail";
    await CreditResource.makeNew(auth, {
      type: "committed",
      initialAmountMicroUsd: pack.creditMicroUsd,
      consumedAmountMicroUsd: 0,
      invoiceOrLineItemId: reference,
    });

    const outcome = await grantCreditPackForPayment({
      auth,
      paymentReference: reference,
      packCode: pack.code,
    });

    expect(outcome.status).toBe("tier_grant_failed");
    const credits = await CreditResource.listAll(auth);
    expect(credits[0].startDate).not.toBeNull();
  });
});
