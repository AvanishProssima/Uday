import { upsertFreePlans } from "@app/lib/plans/free_plans";
import {
  FREE_TRIAL_PHONE_PLAN_CODE,
  PRO_PLAN_120_CODE,
} from "@app/lib/plans/plan_codes";
import { CouponResource } from "@app/lib/resources/coupon_resource";
import { SubscriptionResource } from "@app/lib/resources/subscription_resource";
import { CouponFactory } from "@app/tests/utils/CouponFactory";
import { createPrivateApiMockRequest } from "@app/tests/utils/generic_private_api_tests";
import { WorkspaceFactory } from "@app/tests/utils/WorkspaceFactory";
import { honoApp } from "@front-api/app";
import { describe, expect, it } from "vitest";

function redeem(workspace: { sId: string }, body: unknown) {
  return honoApp.request(`/api/w/${workspace.sId}/coupon/redeem`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
}

const DAY_MS = 24 * 60 * 60 * 1000;

// Redeeming a free-access coupon models a real user journey from the default
// (free, never-ending) workspace state, not the PRO test fixture.
async function freeAdminWorkspace() {
  const workspace = await WorkspaceFactory.freeNoProductAccess();
  return createPrivateApiMockRequest({
    method: "POST",
    role: "admin",
    workspace,
  });
}

describe("POST /api/w/:wId/coupon/redeem", () => {
  it("returns 400 when code is missing", async () => {
    const { workspace } = await createPrivateApiMockRequest({
      method: "POST",
      role: "admin",
    });

    const response = await redeem(workspace, {});

    expect(response.status).toBe(400);
    expect((await response.json()).error.type).toBe("invalid_request_error");
  });

  it("returns 404 for an unknown coupon code", async () => {
    const { workspace } = await createPrivateApiMockRequest({
      method: "POST",
      role: "admin",
    });

    const response = await redeem(workspace, { code: "UNKNOWN" });

    expect(response.status).toBe(404);
    expect((await response.json()).error.type).toBe("coupon_not_found");
  });

  it("returns 400 (coupon_not_redeemable) for a seat coupon", async () => {
    const coupon = await CouponFactory.create({ discountType: "seat" });
    const { workspace } = await createPrivateApiMockRequest({
      method: "POST",
      role: "admin",
    });

    const response = await redeem(workspace, { code: coupon.code });

    expect(response.status).toBe(400);
    expect((await response.json()).error.type).toBe("coupon_not_redeemable");
  });

  it("returns 400 for a non-admin (regular member)", async () => {
    const coupon = await CouponFactory.create({
      discountType: "credit_pool_top_up",
    });
    const { workspace } = await createPrivateApiMockRequest({
      method: "POST",
      role: "user",
    });

    const response = await redeem(workspace, { code: coupon.code });

    expect(response.status).toBe(403);
  });
});

describe("POST /api/w/:wId/coupon/redeem — free_access coupons", () => {
  it("grants the coupon's plan for durationDays and returns the coupon payload", async () => {
    const coupon = await CouponFactory.create({
      discountType: "free_access",
      amount: 0,
      durationDays: 30,
      planCode: PRO_PLAN_120_CODE,
    });
    const { workspace } = await freeAdminWorkspace();

    const response = await redeem(workspace, { code: coupon.code });

    expect(response.status).toBe(200);
    const body = await response.json();
    expect(body.coupon.code).toBe(coupon.code);
    expect(body.coupon.discountType).toBe("free_access");
    expect(typeof body.redemptionId).toBe("string");

    const subscription =
      await SubscriptionResource.fetchActiveByWorkspaceModelId(workspace.id);
    expect(subscription?.getPlan().code).toBe(PRO_PLAN_120_CODE);
    expect(subscription?.status).toBe("active");
    expect(subscription?.endDate?.getTime()).toBeGreaterThan(
      Date.now() + 29 * DAY_MS
    );
    expect(subscription?.endDate?.getTime()).toBeLessThan(
      Date.now() + 31 * DAY_MS
    );

    const refetched = await CouponResource.findByCode(coupon.code);
    expect(refetched?.redemptionCount).toBe(1);
  });

  it("stacks a second coupon on the same plan by extending the end date", async () => {
    const first = await CouponFactory.create({
      discountType: "free_access",
      amount: 0,
      durationDays: 30,
      planCode: PRO_PLAN_120_CODE,
    });
    const second = await CouponFactory.create({
      discountType: "free_access",
      amount: 0,
      durationDays: 60,
      planCode: PRO_PLAN_120_CODE,
    });
    const { workspace } = await freeAdminWorkspace();

    expect((await redeem(workspace, { code: first.code })).status).toBe(200);
    expect((await redeem(workspace, { code: second.code })).status).toBe(200);

    const subscription =
      await SubscriptionResource.fetchActiveByWorkspaceModelId(workspace.id);
    expect(subscription?.getPlan().code).toBe(PRO_PLAN_120_CODE);
    expect(subscription?.endDate?.getTime()).toBeGreaterThan(
      Date.now() + 59 * DAY_MS
    );
  });

  it("keeps a later current end date when the coupon would shorten it", async () => {
    const long = await CouponFactory.create({
      discountType: "free_access",
      amount: 0,
      durationDays: 90,
      planCode: PRO_PLAN_120_CODE,
    });
    const short = await CouponFactory.create({
      discountType: "free_access",
      amount: 0,
      durationDays: 7,
      planCode: PRO_PLAN_120_CODE,
    });
    const { workspace } = await freeAdminWorkspace();

    expect((await redeem(workspace, { code: long.code })).status).toBe(200);
    expect((await redeem(workspace, { code: short.code })).status).toBe(200);

    const subscription =
      await SubscriptionResource.fetchActiveByWorkspaceModelId(workspace.id);
    expect(subscription?.endDate?.getTime()).toBeGreaterThan(
      Date.now() + 89 * DAY_MS
    );
  });

  it("preserves a never-ending paid grant when switching plans", async () => {
    // The default fixture workspace sits on a never-ending paid plan; stacking
    // a coupon on top must never shorten that access to the coupon's window.
    const coupon = await CouponFactory.create({
      discountType: "free_access",
      amount: 0,
      durationDays: 30,
      planCode: PRO_PLAN_120_CODE,
    });
    const { workspace } = await createPrivateApiMockRequest({
      method: "POST",
      role: "admin",
    });

    const response = await redeem(workspace, { code: coupon.code });

    expect(response.status).toBe(200);
    const subscription =
      await SubscriptionResource.fetchActiveByWorkspaceModelId(workspace.id);
    expect(subscription?.getPlan().code).toBe(PRO_PLAN_120_CODE);
    expect(subscription?.endDate).toBeNull();
  });

  it("rejects a second redemption of the same coupon by the same workspace", async () => {
    const coupon = await CouponFactory.create({
      discountType: "free_access",
      amount: 0,
      durationDays: 30,
      planCode: PRO_PLAN_120_CODE,
    });
    const { workspace } = await createPrivateApiMockRequest({
      method: "POST",
      role: "admin",
    });

    expect((await redeem(workspace, { code: coupon.code })).status).toBe(200);

    const response = await redeem(workspace, { code: coupon.code });

    expect(response.status).toBe(400);
    const body = await response.json();
    expect(body.error.type).toBe("coupon_not_redeemable");
    expect(body.error.message).toContain("already been redeemed");
  });

  it("returns 400 for an expired free_access coupon", async () => {
    const coupon = await CouponFactory.create({
      discountType: "free_access",
      amount: 0,
      durationDays: 30,
      planCode: PRO_PLAN_120_CODE,
      expirationDate: new Date(Date.now() - DAY_MS),
    });
    const { workspace } = await createPrivateApiMockRequest({
      method: "POST",
      role: "admin",
    });

    const response = await redeem(workspace, { code: coupon.code });

    expect(response.status).toBe(400);
    expect((await response.json()).error.type).toBe("coupon_not_redeemable");
  });

  it("returns 400 for an exhausted free_access coupon", async () => {
    const coupon = await CouponFactory.create({
      discountType: "free_access",
      amount: 0,
      durationDays: 30,
      planCode: PRO_PLAN_120_CODE,
      maxRedemptions: 1,
      redemptionCount: 1,
    });
    const { workspace } = await createPrivateApiMockRequest({
      method: "POST",
      role: "admin",
    });

    const response = await redeem(workspace, { code: coupon.code });

    expect(response.status).toBe(400);
    expect((await response.json()).error.type).toBe("coupon_not_redeemable");
  });

  it("rolls back the redemption when the coupon's plan does not exist", async () => {
    const coupon = await CouponFactory.create({
      discountType: "free_access",
      amount: 0,
      durationDays: 30,
      planCode: "NO_SUCH_PLAN",
    });
    const { workspace } = await createPrivateApiMockRequest({
      method: "POST",
      role: "admin",
    });

    const response = await redeem(workspace, { code: coupon.code });

    expect(response.status).toBe(500);

    // The pending redemption was rolled back: the count is released and no
    // active redemption row remains, so the coupon can be fixed and re-used.
    const refetched = await CouponResource.findByCode(coupon.code);
    expect(refetched?.redemptionCount).toBe(0);

    const subscription =
      await SubscriptionResource.fetchActiveByWorkspaceModelId(workspace.id);
    expect(subscription?.getPlan().code).not.toBe("NO_SUCH_PLAN");
  });

  it("rejects coupons granting a free-class plan (they would lapse destructively)", async () => {
    await upsertFreePlans(FREE_TRIAL_PHONE_PLAN_CODE);
    const coupon = await CouponFactory.create({
      discountType: "free_access",
      amount: 0,
      durationDays: 30,
      planCode: FREE_TRIAL_PHONE_PLAN_CODE,
    });
    const { workspace } = await createPrivateApiMockRequest({
      method: "POST",
      role: "admin",
    });

    const response = await redeem(workspace, { code: coupon.code });

    expect(response.status).toBe(400);
    expect((await response.json()).error.type).toBe("coupon_not_redeemable");

    // The redemption count is untouched — nothing was created to roll back.
    const refetched = await CouponResource.findByCode(coupon.code);
    expect(refetched?.redemptionCount).toBe(0);
  });

  it("returns 403 for a non-admin (regular member)", async () => {
    const coupon = await CouponFactory.create({
      discountType: "free_access",
      amount: 0,
      durationDays: 30,
      planCode: PRO_PLAN_120_CODE,
    });
    const { workspace } = await createPrivateApiMockRequest({
      method: "POST",
      role: "user",
    });

    const response = await redeem(workspace, { code: coupon.code });

    expect(response.status).toBe(403);
  });
});
