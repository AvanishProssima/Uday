import { Authenticator } from "@app/lib/auth";
import { grantCreditPackForPayment } from "@app/lib/credits/pack_grant";
import { CREDIT_PACKS } from "@app/lib/plans/credit_packs";
import { CreditResource } from "@app/lib/resources/credit_resource";
import { SubscriptionResource } from "@app/lib/resources/subscription_resource";
import { createResourceTest } from "@app/tests/utils/generic_resource_tests";
import { WorkspaceFactory } from "@app/tests/utils/WorkspaceFactory";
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
    const reference = "plink_start_fail";
    await CreditResource.makeNew(auth, {
      type: "committed",
      initialAmountMicroUsd: pack.creditMicroUsd,
      consumedAmountMicroUsd: 0,
      invoiceOrLineItemId: reference,
    });
    vi.spyOn(CreditResource.prototype, "start").mockResolvedValue(
      new Err(new Error("start exploded"))
    );

    const outcome = await grantCreditPackForPayment({
      auth,
      paymentReference: reference,
      packCode: pack.code,
    });

    expect(outcome.status).toBe("start_failed");
    expect(grantSpy).not.toHaveBeenCalled();
  });

  it("reports already_granted when it loses the start race to a concurrent delivery", async () => {
    const reference = "plink_lost_race";
    const pending = await CreditResource.makeNew(auth, {
      type: "committed",
      initialAmountMicroUsd: pack.creditMicroUsd,
      consumedAmountMicroUsd: 0,
      invoiceOrLineItemId: reference,
    });
    // The guard sees the pending row; the start loses the conditional
    // UPDATE race; the disambiguating re-fetch sees the winner's start.
    const fetchSpy = vi
      .spyOn(CreditResource, "fetchByInvoiceOrLineItemId")
      .mockResolvedValueOnce(pending)
      .mockResolvedValueOnce({ startDate: new Date() } as never);
    vi.spyOn(CreditResource.prototype, "start").mockResolvedValue(
      new Err(new Error("Credit already started"))
    );

    const outcome = await grantCreditPackForPayment({
      auth,
      paymentReference: reference,
      packCode: pack.code,
    });

    expect(outcome.status).toBe("already_granted");
    expect(grantSpy).not.toHaveBeenCalled();
    expect(fetchSpy).toHaveBeenCalledTimes(2);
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

describe("grantCreditPackForPayment — real grant path (no grant mock)", () => {
  const DAY_MS = 24 * 60 * 60 * 1000;
  const proPack = CREDIT_PACKS[0];
  const maxPack = CREDIT_PACKS[1];
  let auth: Authenticator;
  let workspaceId: number;

  beforeEach(async () => {
    // The mocked describe above leaves the grant spied — restore so this
    // suite exercises internalGrantOrExtendBackendPlan for real.
    vi.restoreAllMocks();
    const workspace = await WorkspaceFactory.freeNoProductAccess();
    auth = await Authenticator.internalAdminForWorkspace(workspace.sId);
    workspaceId = workspace.id;
  });

  const grant = async (pack: (typeof CREDIT_PACKS)[number], ref: string) => {
    await CreditResource.makeNew(auth, {
      type: "committed",
      initialAmountMicroUsd: pack.creditMicroUsd,
      consumedAmountMicroUsd: 0,
      invoiceOrLineItemId: ref,
    });
    const outcome = await grantCreditPackForPayment({
      auth,
      paymentReference: ref,
      packCode: pack.code,
    });
    expect(outcome.status).toBe("granted");
  };

  it("grants a pack on a fresh free workspace, stacks a repurchase, switches cross-pack", async () => {
    await grant(proPack, "plink_real_1");
    let sub =
      await SubscriptionResource.fetchActiveByWorkspaceModelId(workspaceId);
    expect(sub?.getPlan().code).toBe(proPack.planCode);
    expect(sub?.endDate?.getTime()).toBeGreaterThan(Date.now() + 29 * DAY_MS);
    expect(sub?.endDate?.getTime()).toBeLessThan(Date.now() + 31 * DAY_MS);

    // Same-pack repurchase: the stacking rule must not shrink the window.
    await grant(proPack, "plink_real_2");
    sub = await SubscriptionResource.fetchActiveByWorkspaceModelId(workspaceId);
    expect(sub?.getPlan().code).toBe(proPack.planCode);
    expect(sub?.endDate?.getTime()).toBeGreaterThan(Date.now() + 29 * DAY_MS);

    // Cross-pack purchase: re-subscribes onto the new pack's plan.
    await grant(maxPack, "plink_real_3");
    sub = await SubscriptionResource.fetchActiveByWorkspaceModelId(workspaceId);
    expect(sub?.getPlan().code).toBe(maxPack.planCode);
    expect(sub?.endDate?.getTime()).toBeGreaterThan(Date.now() + 29 * DAY_MS);

    // All three wallets are live.
    const credits = await CreditResource.listAll(auth);
    expect(credits.filter((c) => c.startDate != null)).toHaveLength(3);
  });
});
