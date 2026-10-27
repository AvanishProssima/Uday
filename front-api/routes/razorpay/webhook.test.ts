import apiConfig from "@app/lib/api/config";

import type { Authenticator } from "@app/lib/auth";
import { CREDIT_PACKS } from "@app/lib/plans/credit_packs";
import { CreditResource } from "@app/lib/resources/credit_resource";
import { SubscriptionResource } from "@app/lib/resources/subscription_resource";
import { createPrivateApiMockRequest } from "@app/tests/utils/generic_private_api_tests";
import { WorkspaceFactory } from "@app/tests/utils/WorkspaceFactory";
import { honoApp } from "@front-api/app";
import crypto from "crypto";
import { beforeEach, describe, expect, it, vi } from "vitest";

const WEBHOOK_SECRET = "webhook_secret_test_front_api_setup";
const pack = CREDIT_PACKS[0];

function sign(rawBody: string): string {
  return crypto
    .createHmac("sha256", WEBHOOK_SECRET)
    .update(Buffer.from(rawBody, "utf8"))
    .digest("hex");
}

async function postWebhook(
  payload: unknown,
  { signature }: { signature?: string } = {}
): Promise<Response> {
  const rawBody = JSON.stringify(payload);
  return honoApp.request("/api/razorpay/webhook", {
    method: "POST",
    headers: {
      "content-type": "application/json",
      "x-razorpay-signature": signature ?? sign(rawBody),
      "x-razorpay-event-id": "evt_test_1",
    },
    body: rawBody,
  });
}

function paymentLinkPaidEvent({
  linkId,
  workspaceId,
  packCode,
}: {
  linkId: string;
  workspaceId: string;
  packCode: string;
}) {
  return {
    event: "payment_link.paid",
    payload: {
      payment_link: {
        entity: {
          id: linkId,
          entity: "payment_link",
          status: "paid",
          amount: 249900,
          reference_id: `${workspaceId}:${packCode}:123`,
          notes: {
            workspace_id: workspaceId,
            credit_pack: packCode,
          },
        },
      },
      payment: {
        entity: {
          id: "pay_test_1",
          status: "captured",
          payment_link_id: linkId,
        },
      },
    },
  };
}

describe("POST /api/razorpay/webhook", () => {
  let workspaceSId: string;
  let workspaceId: number;
  let auth: Authenticator;

  beforeEach(async () => {
    vi.restoreAllMocks();
    // Route tests must see the same secret the fixtures are signed with.
    vi.spyOn(apiConfig, "getRazorpayWebhookSecret").mockReturnValue(
      WEBHOOK_SECRET
    );
    const workspace = await WorkspaceFactory.freeNoProductAccess();
    workspaceSId = workspace.sId;
    workspaceId = workspace.id;
    ({ auth } = await createPrivateApiMockRequest({
      method: "POST",
      role: "admin",
      workspace,
    }));
  });

  it("rejects a bad signature with 403 and no state change", async () => {
    await CreditResource.makeNew(auth, {
      type: "committed",
      initialAmountMicroUsd: pack.creditMicroUsd,
      consumedAmountMicroUsd: 0,
      invoiceOrLineItemId: "plink_bad_sig",
    });

    const res = await postWebhook(
      paymentLinkPaidEvent({
        linkId: "plink_bad_sig",
        workspaceId: workspaceSId,
        packCode: pack.code,
      }),
      { signature: "deadbeef" }
    );

    expect(res.status).toBe(403);
    const credits = await CreditResource.listAll(auth);
    expect(credits[0].startDate).toBeNull();
  });

  it("grants a pack end-to-end on a correctly signed payment_link.paid", async () => {
    await CreditResource.makeNew(auth, {
      type: "committed",
      initialAmountMicroUsd: pack.creditMicroUsd,
      consumedAmountMicroUsd: 0,
      invoiceOrLineItemId: "plink_ok_1",
    });

    const res = await postWebhook(
      paymentLinkPaidEvent({
        linkId: "plink_ok_1",
        workspaceId: workspaceSId,
        packCode: pack.code,
      })
    );

    expect(res.status).toBe(200);
    const credits = await CreditResource.listAll(auth);
    expect(credits[0].startDate).not.toBeNull();
    const sub =
      await SubscriptionResource.fetchActiveByWorkspaceModelId(workspaceId);
    expect(sub?.getPlan().code).toBe(pack.planCode);
  });

  it("grants exactly once when the same paid event is delivered twice", async () => {
    await CreditResource.makeNew(auth, {
      type: "committed",
      initialAmountMicroUsd: pack.creditMicroUsd,
      consumedAmountMicroUsd: 0,
      invoiceOrLineItemId: "plink_replay_1",
    });
    const event = paymentLinkPaidEvent({
      linkId: "plink_replay_1",
      workspaceId: workspaceSId,
      packCode: pack.code,
    });

    expect((await postWebhook(event)).status).toBe(200);
    expect((await postWebhook(event)).status).toBe(200);

    const sub =
      await SubscriptionResource.fetchActiveByWorkspaceModelId(workspaceId);
    // One grant window (~30d), not two stacked (~60d).
    expect(sub?.endDate?.getTime()).toBeLessThan(
      Date.now() + 31 * 24 * 60 * 60 * 1000
    );
    expect(sub?.endDate?.getTime()).toBeGreaterThan(
      Date.now() + 29 * 24 * 60 * 60 * 1000
    );
  });

  it("deletes the pending row on payment_link.cancelled", async () => {
    await CreditResource.makeNew(auth, {
      type: "committed",
      initialAmountMicroUsd: pack.creditMicroUsd,
      consumedAmountMicroUsd: 0,
      invoiceOrLineItemId: "plink_cancel_1",
    });

    const res = await postWebhook({
      event: "payment_link.cancelled",
      payload: {
        payment_link: {
          entity: {
            id: "plink_cancel_1",
            status: "cancelled",
            notes: { workspace_id: workspaceSId, credit_pack: pack.code },
          },
        },
      },
    });

    expect(res.status).toBe(200);
    const credits = await CreditResource.listAll(auth);
    expect(credits).toHaveLength(0);
  });

  it("leaves a started credit untouched when a cancelled event races a paid one", async () => {
    const credit = await CreditResource.makeNew(auth, {
      type: "committed",
      initialAmountMicroUsd: pack.creditMicroUsd,
      consumedAmountMicroUsd: 0,
      invoiceOrLineItemId: "plink_cancel_race",
    });
    await credit.start(auth);

    const res = await postWebhook({
      event: "payment_link.cancelled",
      payload: {
        payment_link: {
          entity: {
            id: "plink_cancel_race",
            status: "cancelled",
            notes: { workspace_id: workspaceSId, credit_pack: pack.code },
          },
        },
      },
    });

    expect(res.status).toBe(200);
    const credits = await CreditResource.listAll(auth);
    expect(credits).toHaveLength(1);
    expect(credits[0].startDate).not.toBeNull();
  });

  it("treats payment.failed as per-attempt: logged, no state change (the per-attempt trap)", async () => {
    await CreditResource.makeNew(auth, {
      type: "committed",
      initialAmountMicroUsd: pack.creditMicroUsd,
      consumedAmountMicroUsd: 0,
      invoiceOrLineItemId: "plink_fail_attempt",
    });

    const res = await postWebhook({
      event: "payment.failed",
      payload: {
        payment: {
          entity: {
            id: "pay_fail_1",
            status: "failed",
            error_description: "UPI collect timed out",
          },
        },
      },
    });

    expect(res.status).toBe(200);
    const credits = await CreditResource.listAll(auth);
    expect(credits).toHaveLength(1);
    expect(credits[0].startDate).toBeNull();
  });

  it("freezes the credit on chargeback.created when the payment correlates to the link", async () => {
    const credit = await CreditResource.makeNew(auth, {
      type: "committed",
      initialAmountMicroUsd: pack.creditMicroUsd,
      consumedAmountMicroUsd: 0,
      invoiceOrLineItemId: "plink_chargeback",
    });
    await credit.start(auth);

    const res = await postWebhook({
      event: "chargeback.created",
      payload: {
        payment: {
          entity: {
            id: "pay_chargeback_1",
            status: "captured",
            payment_link_id: "plink_chargeback",
            notes: { workspace_id: workspaceSId },
          },
        },
      },
    });

    expect(res.status).toBe(200);
    const credits = await CreditResource.listAll(auth);
    expect(credits[0].initialAmountMicroUsd).toBe(
      credits[0].consumedAmountMicroUsd
    );
  });

  it("answers 200 without state change on refund.processed (manual reversal path)", async () => {
    const credit = await CreditResource.makeNew(auth, {
      type: "committed",
      initialAmountMicroUsd: pack.creditMicroUsd,
      consumedAmountMicroUsd: 0,
      invoiceOrLineItemId: "plink_refunded",
    });
    await credit.start(auth);

    const res = await postWebhook({
      event: "refund.processed",
      payload: {
        payment: { entity: { id: "pay_refund_1", status: "refunded" } },
      },
    });

    expect(res.status).toBe(200);
    const credits = await CreditResource.listAll(auth);
    expect(credits[0].initialAmountMicroUsd).toBe(pack.creditMicroUsd);
  });

  it("answers 200 on unknown events", async () => {
    const res = await postWebhook({
      event: "settlement.processed",
      payload: {},
    });
    expect(res.status).toBe(200);
  });

  it("answers 200 without granting when routing notes are absent (not our flow)", async () => {
    const res = await postWebhook({
      event: "payment_link.paid",
      payload: {
        payment_link: {
          entity: { id: "plink_foreign", status: "paid", notes: {} },
        },
      },
    });
    // Handled as not-ours: success (Razorpay must not retry), no grant.
    expect(res.status).toBe(200);
    expect(await CreditResource.listAll(auth)).toHaveLength(0);
  });

  it("answers 400 on valid-signature malformed JSON", async () => {
    const rawBody = "not json at all";
    const res = await honoApp.request("/api/razorpay/webhook", {
      method: "POST",
      headers: {
        "content-type": "application/json",
        "x-razorpay-signature": sign(rawBody),
      },
      body: rawBody,
    });
    expect(res.status).toBe(400);
  });

  it("answers 200 without granting when notes reference an unknown workspace", async () => {
    const res = await postWebhook(
      paymentLinkPaidEvent({
        linkId: "plink_unknown_ws",
        workspaceId: "w_doesnotexist",
        packCode: pack.code,
      })
    );
    expect(res.status).toBe(200);
    expect(await CreditResource.listAll(auth)).toHaveLength(0);
  });

  it("answers 200 on the GET probe", async () => {
    const res = await honoApp.request("/api/razorpay/webhook", {
      method: "GET",
    });
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ success: true });
  });
});
