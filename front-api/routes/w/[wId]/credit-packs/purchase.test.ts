import { Authenticator } from "@app/lib/auth";
import { upsertFreePlans } from "@app/lib/plans/free_plans";
import { CreditResource } from "@app/lib/resources/credit_resource";
import { WorkspaceResource } from "@app/lib/resources/workspace_resource";
import { createPrivateApiMockRequest } from "@app/tests/utils/generic_private_api_tests";
import { WorkspaceFactory } from "@app/tests/utils/WorkspaceFactory";
import { honoApp } from "@front-api/app";
import { describe, expect, it, vi } from "vitest";

// Two seams:
// - the Stripe CLIENT is faked (customer create/retrieve) so the purchase
//   orchestration's customer binding and card check run for real;
// - the upstream charge rail (createProCreditPurchase: invoice → finalize →
//   pay-now → pending credit) is stubbed, recording its arguments and
//   creating the pending credit row exactly like the real implementation —
//   the rail itself is battle-tested upstream code, not this ticket's unit.
const fakeStripe = vi.hoisted(() => {
  const state: {
    defaultPaymentMethod: string | null;
    setupSessionStatus: string | null;
    purchaseCalls: Array<Record<string, unknown>>;
  } = {
    defaultPaymentMethod: "pm_test_card",
    setupSessionStatus: null,
    purchaseCalls: [],
  };

  return {
    state,
    client: {
      customers: {
        create: vi.fn(async () => ({ id: "cus_test_pack" })),
        retrieve: vi.fn(async () => ({
          id: "cus_test_pack",
          deleted: false,
          invoice_settings: {
            default_payment_method: state.defaultPaymentMethod,
          },
        })),
        update: vi.fn(async () => ({})),
      },
      checkout: {
        sessions: {
          retrieve: vi.fn(async (id: string) => ({
            id,
            status: state.setupSessionStatus ?? "complete",
            customer: "cus_test_pack",
            setup_intent: "seti_test",
          })),
        },
      },
      setupIntents: {
        retrieve: vi.fn(async () => ({
          id: "seti_test",
          payment_method: "pm_captured_card",
        })),
      },
    },
  };
});

vi.mock(import("@app/lib/plans/stripe"), async (importOriginal) => {
  const mod = await importOriginal<typeof import("@app/lib/plans/stripe")>();
  return {
    ...mod,
    getStripeClient: (() =>
      fakeStripe.client) as unknown as typeof mod.getStripeClient,
  };
});

vi.mock(import("@app/lib/credits/committed"), async (importOriginal) => {
  const mod =
    await importOriginal<typeof import("@app/lib/credits/committed")>();
  const { Ok } = await import("@app/types/shared/result");
  return {
    ...mod,
    createProCreditPurchase: vi.fn(
      async ({
        auth,
        billingTarget,
        amountMicroUsd,
        metadata,
      }: Parameters<typeof mod.createProCreditPurchase>[0]) => {
        fakeStripe.state.purchaseCalls.push({
          billingTarget,
          amountMicroUsd,
          metadata,
        });
        await CreditResource.makeNew(auth, {
          type: "committed",
          initialAmountMicroUsd: amountMicroUsd,
          consumedAmountMicroUsd: 0,
          invoiceOrLineItemId: "in_test_pack",
        });
        return new Ok({ invoiceId: "in_test_pack", paymentUrl: null });
      }
    ),
  };
});

function postPurchase(workspace: { sId: string }, body: unknown) {
  return honoApp.request(`/api/w/${workspace.sId}/credit-packs/purchase`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
}

describe("POST /api/w/:wId/credit-packs/purchase", () => {
  it("charges the workspace card, binds the customer, and creates a pending pack credit", async () => {
    const workspace = await WorkspaceFactory.basic();
    const { workspace: ws } = await createPrivateApiMockRequest({
      method: "POST",
      role: "admin",
      workspace,
    });
    // Free plans are seeded on demand; PRO_PLAN_30 self-seeds on purchase.
    await upsertFreePlans("FREE_UPGRADED_PLAN");

    const response = await postPurchase(ws, { packCode: "PRO_PACK_30" });

    expect(response.status).toBe(200);
    const body = await response.json();
    expect(body.invoiceId).toBe("in_test_pack");
    expect(body.paymentUrl).toBeNull();

    // The workspace is now bound to its Stripe customer.
    const refreshed = await WorkspaceResource.fetchById(ws.sId);
    expect(refreshed?.stripeCustomerId).toBe("cus_test_pack");

    // A pending committed credit keyed to the invoice holds the pack value.
    const adminAuth = await Authenticator.internalAdminForWorkspace(ws.sId);
    const credit = await CreditResource.fetchByInvoiceOrLineItemId(
      adminAuth,
      "in_test_pack"
    );
    expect(credit?.initialAmountMicroUsd).toBe(30_000_000);
    expect(credit?.startDate).toBeNull();

    // The charge rail received the pack routing metadata the webhook reads.
    expect(fakeStripe.state.purchaseCalls).toHaveLength(1);
    expect(fakeStripe.state.purchaseCalls[0]).toMatchObject({
      amountMicroUsd: 30_000_000,
      metadata: {
        credit_pack: "PRO_PACK_30",
        pack_plan_code: "PRO_PLAN_30",
      },
    });
  });

  it("returns 400 when no card is on file", async () => {
    fakeStripe.state.defaultPaymentMethod = null;
    try {
      const workspace = await WorkspaceFactory.basic();
      const { workspace: ws } = await createPrivateApiMockRequest({
        method: "POST",
        role: "admin",
        workspace,
      });

      const response = await postPurchase(ws, { packCode: "MAX_PACK_120" });

      expect(response.status).toBe(400);
      const body = await response.json();
      expect(body.error.message).toContain("No card on file");
    } finally {
      fakeStripe.state.defaultPaymentMethod = "pm_test_card";
    }
  });

  it("returns 403 for a non-admin member", async () => {
    const { workspace } = await createPrivateApiMockRequest({
      method: "POST",
      role: "user",
    });

    const response = await postPurchase(workspace, {
      packCode: "PRO_PACK_30",
    });

    expect(response.status).toBe(403);
  });

  it("returns 400 for an unknown pack code", async () => {
    const { workspace } = await createPrivateApiMockRequest({
      method: "POST",
      role: "admin",
    });

    const response = await postPurchase(workspace, {
      packCode: "NOT_A_PACK",
    });

    expect(response.status).toBe(400);
  });
});

describe("GET /api/w/:wId/credit-packs/status", () => {
  it("reports a pending purchase by invoice id", async () => {
    const workspace = await WorkspaceFactory.basic();
    const { workspace: ws } = await createPrivateApiMockRequest({
      method: "GET",
      role: "admin",
      workspace,
    });
    const auth = await Authenticator.internalAdminForWorkspace(ws.sId);
    await CreditResource.makeNew(auth, {
      type: "committed",
      initialAmountMicroUsd: 30_000_000,
      consumedAmountMicroUsd: 0,
      invoiceOrLineItemId: "in_status_test",
    });

    const response = await honoApp.request(
      `/api/w/${ws.sId}/credit-packs/status?invoiceId=in_status_test`
    );

    expect(response.status).toBe(200);
    expect((await response.json()).status).toBe("pending");
  });

  it("returns 404 for an unknown invoice", async () => {
    const { workspace } = await createPrivateApiMockRequest({
      method: "GET",
      role: "admin",
    });

    const response = await honoApp.request(
      `/api/w/${workspace.sId}/credit-packs/status?invoiceId=in_unknown`
    );

    expect(response.status).toBe(404);
  });
});

describe("POST /api/w/:wId/credit-packs/setup/confirm", () => {
  it("binds the Stripe customer and promotes the captured card to default", async () => {
    const workspace = await WorkspaceFactory.basic();
    const { workspace: ws } = await createPrivateApiMockRequest({
      method: "POST",
      role: "admin",
      workspace,
    });
    fakeStripe.state.setupSessionStatus = "complete";

    const response = await honoApp.request(
      `/api/w/${ws.sId}/credit-packs/setup/confirm`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ sessionId: "cs_test_setup" }),
      }
    );

    expect(response.status).toBe(200);
    expect((await response.json()).status).toBe("complete");
    const refreshed = await WorkspaceResource.fetchById(ws.sId);
    expect(refreshed?.stripeCustomerId).toBe("cus_test_pack");
    expect(fakeStripe.client.customers.update).toHaveBeenCalledWith(
      "cus_test_pack",
      { invoice_settings: { default_payment_method: "pm_captured_card" } }
    );
  });

  it("reports an incomplete session without binding anything", async () => {
    fakeStripe.state.setupSessionStatus = "open";
    try {
      const workspace = await WorkspaceFactory.basic();
      const { workspace: ws } = await createPrivateApiMockRequest({
        method: "POST",
        role: "admin",
        workspace,
      });

      const response = await honoApp.request(
        `/api/w/${ws.sId}/credit-packs/setup/confirm`,
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ sessionId: "cs_test_open" }),
        }
      );

      expect(response.status).toBe(200);
      expect((await response.json()).status).toBe("incomplete");
      const refreshed = await WorkspaceResource.fetchById(ws.sId);
      expect(refreshed?.stripeCustomerId).toBeFalsy();
    } finally {
      fakeStripe.state.setupSessionStatus = null;
    }
  });
});
