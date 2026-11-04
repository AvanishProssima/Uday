import { Authenticator } from "@app/lib/auth";
import { upsertFreePlans } from "@app/lib/plans/free_plans";
import { CreditResource } from "@app/lib/resources/credit_resource";
import { FeatureFlagResource } from "@app/lib/resources/feature_flag_resource";
import { createPrivateApiMockRequest } from "@app/tests/utils/generic_private_api_tests";
import { WorkspaceFactory } from "@app/tests/utils/WorkspaceFactory";
import { honoApp } from "@front-api/app";
import { beforeEach, describe, expect, it, vi } from "vitest";

// The Razorpay client seam is faked (create/fetch); signature verification
// and everything below the seam (row lifecycle, flag gate, lazy cleanup,
// grant machinery) runs for real.
const fakeRazorpay = vi.hoisted(() => {
  const state: {
    nextLinkId: number;
    links: Map<string, { status: string }>;
    createCalls: Array<Record<string, unknown>>;
    failCreate: boolean;
  } = {
    nextLinkId: 0,
    links: new Map(),
    createCalls: [],
    failCreate: false,
  };
  return { state };
});

vi.mock(import("@app/lib/payments/razorpay"), async (importOriginal) => {
  const mod =
    await importOriginal<typeof import("@app/lib/payments/razorpay")>();
  return {
    ...mod,
    createRazorpayPaymentLink: vi.fn(
      async ({
        amount,
        notes,
        referenceId,
      }: {
        amount: number;
        notes: Record<string, string>;
        referenceId: string;
      }) => {
        if (fakeRazorpay.state.failCreate) {
          throw new mod.RazorpayApiError("boom", 500, "{}");
        }
        const id = `plink_test_${++fakeRazorpay.state.nextLinkId}`;
        fakeRazorpay.state.links.set(id, { status: "created" });
        fakeRazorpay.state.createCalls.push({ amount, notes, referenceId });
        return {
          id,
          short_url: `https://rzp.io/i/${id}`,
          status: "created",
          notes,
          reference_id: referenceId,
          amount,
          currency: "INR",
          entity: "payment_link",
          expire_by: null,
          expired_at: null,
          cancelled_at: null,
          amount_paid: 0,
          created_at: 0,
        } as Awaited<ReturnType<typeof mod.createRazorpayPaymentLink>>;
      }
    ),
    fetchRazorpayPaymentLink: vi.fn(async (id: string) => {
      const link = fakeRazorpay.state.links.get(id);
      if (!link) {
        throw new mod.RazorpayApiError("not found", 404, "{}");
      }
      return {
        id,
        status: link.status,
        notes: {},
        reference_id: null,
        amount: 0,
        currency: "INR",
        short_url: "",
        entity: "payment_link",
        expire_by: null,
        expired_at: null,
        cancelled_at: null,
        amount_paid: 0,
        created_at: 0,
      } as Awaited<ReturnType<typeof mod.fetchRazorpayPaymentLink>>;
    }),
  };
});

function postPurchase(workspace: { sId: string }, body: unknown) {
  return honoApp.request(`/api/w/${workspace.sId}/credit-packs/purchase`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
}

async function adminWorkspaceWithFlag() {
  const workspace = await WorkspaceFactory.basic();
  await FeatureFlagResource.enable(workspace, "prepaid_packs_razorpay");
  // Free plans are seeded on demand; PRO_PLAN_30 self-seeds on purchase.
  await upsertFreePlans("FREE_UPGRADED_PLAN");
  const { workspace: ws } = await createPrivateApiMockRequest({
    method: "POST",
    role: "admin",
    workspace,
  });
  return ws;
}

describe("POST /api/w/:wId/credit-packs/purchase", () => {
  beforeEach(() => {
    fakeRazorpay.state.nextLinkId = 0;
    fakeRazorpay.state.links = new Map();
    fakeRazorpay.state.createCalls = [];
    fakeRazorpay.state.failCreate = false;
    vi.clearAllMocks();
  });

  it("creates a hosted INR payment link and a pending row keyed by it", async () => {
    const ws = await adminWorkspaceWithFlag();

    const response = await postPurchase(ws, { packCode: "PRO_PACK_30" });

    expect(response.status).toBe(200);
    const body = await response.json();
    expect(body.paymentId).toBe("plink_test_1");
    expect(body.paymentUrl).toBe("https://rzp.io/i/plink_test_1");

    // The link was created with the catalog's INR price and routing notes.
    expect(fakeRazorpay.state.createCalls).toHaveLength(1);
    expect(fakeRazorpay.state.createCalls[0]).toMatchObject({
      amount: 249_900,
      notes: {
        workspace_id: ws.sId,
        credit_pack: "PRO_PACK_30",
        pack_plan_code: "PRO_PLAN_30",
        pack_duration_days: "30",
      },
      referenceId: expect.stringMatching(/-PRO_PACK_30-[a-z0-9]+$/),
    });

    // A pending committed credit keyed to the link holds the pack value.
    const auth = await Authenticator.internalAdminForWorkspace(ws.sId);
    const credit = await CreditResource.fetchByInvoiceOrLineItemId(
      auth,
      "plink_test_1"
    );
    expect(credit?.initialAmountMicroUsd).toBe(30_000_000);
    expect(credit?.startDate).toBeNull();
  });

  it("refuses with 400 when the workspace flag is off", async () => {
    const workspace = await WorkspaceFactory.basic();
    const { workspace: ws } = await createPrivateApiMockRequest({
      method: "POST",
      role: "admin",
      workspace,
    });

    const response = await postPurchase(ws, { packCode: "PRO_PACK_30" });

    expect(response.status).toBe(400);
    expect((await response.json()).error.message).toContain("not enabled");
    expect(fakeRazorpay.state.createCalls).toHaveLength(0);
    const auth = await Authenticator.internalAdminForWorkspace(ws.sId);
    expect(await CreditResource.listAll(auth)).toHaveLength(0);
  });

  it("returns 502 payment_error when the provider create fails, leaving no row", async () => {
    const ws = await adminWorkspaceWithFlag();
    fakeRazorpay.state.failCreate = true;

    const response = await postPurchase(ws, { packCode: "PRO_PACK_30" });

    expect(response.status).toBe(502);
    const auth = await Authenticator.internalAdminForWorkspace(ws.sId);
    expect(await CreditResource.listAll(auth)).toHaveLength(0);
  });

  it("lazily deletes pending rows whose links are dead before a new purchase", async () => {
    const ws = await adminWorkspaceWithFlag();
    const auth = await Authenticator.internalAdminForWorkspace(ws.sId);
    // One expired link, one link Razorpay never saw (404 orphan).
    fakeRazorpay.state.links.set("plink_dead_expired", { status: "expired" });
    await CreditResource.makeNew(auth, {
      type: "committed",
      initialAmountMicroUsd: 30_000_000,
      consumedAmountMicroUsd: 0,
      invoiceOrLineItemId: "plink_dead_expired",
    });
    await CreditResource.makeNew(auth, {
      type: "committed",
      initialAmountMicroUsd: 30_000_000,
      consumedAmountMicroUsd: 0,
      invoiceOrLineItemId: "plink_dead_orphan",
    });

    const response = await postPurchase(ws, { packCode: "PRO_PACK_30" });

    expect(response.status).toBe(200);
    const credits = await CreditResource.listAll(auth);
    expect(credits).toHaveLength(1);
    expect(credits[0].invoiceOrLineItemId).toBe("plink_test_1");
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
    const ws = await adminWorkspaceWithFlag();

    const response = await postPurchase(ws, { packCode: "NOT_A_PACK" });

    expect(response.status).toBe(400);
  });

  it("refuses loudly when the row write fails after link creation — no paymentUrl leaks", async () => {
    const ws = await adminWorkspaceWithFlag();
    const auth = await Authenticator.internalAdminForWorkspace(ws.sId);
    // Force the row write to fail (the branch a real unique-index
    // violation or DB outage would take).
    vi.spyOn(CreditResource, "makeNew").mockRejectedValueOnce(
      new Error("row write failed")
    );

    const response = await postPurchase(ws, { packCode: "PRO_PACK_30" });

    expect(response.status).toBe(502);
    const body = await response.json();
    expect(JSON.stringify(body)).not.toContain("rzp.io");
    // No row was recorded for the link the buyer never saw.
    const credits = await CreditResource.listAll(auth);
    expect(credits).toHaveLength(0);
  });

  it("skips non-Razorpay pending rows in the sweep", async () => {
    const ws = await adminWorkspaceWithFlag();
    const auth = await Authenticator.internalAdminForWorkspace(ws.sId);
    await CreditResource.makeNew(auth, {
      type: "committed",
      initialAmountMicroUsd: 30_000_000,
      consumedAmountMicroUsd: 0,
      invoiceOrLineItemId: "in_legacy_stripe_row",
    });

    const response = await postPurchase(ws, { packCode: "PRO_PACK_30" });

    expect(response.status).toBe(200);
    const credits = await CreditResource.listAll(auth);
    expect(credits.map((c) => c.invoiceOrLineItemId)).toContain(
      "in_legacy_stripe_row"
    );
  });

  it("keeps pending rows whose links are still live in the sweep", async () => {
    const ws = await adminWorkspaceWithFlag();
    const auth = await Authenticator.internalAdminForWorkspace(ws.sId);
    fakeRazorpay.state.links.set("plink_alive", { status: "created" });
    await CreditResource.makeNew(auth, {
      type: "committed",
      initialAmountMicroUsd: 30_000_000,
      consumedAmountMicroUsd: 0,
      invoiceOrLineItemId: "plink_alive",
    });

    const response = await postPurchase(ws, { packCode: "PRO_PACK_30" });

    expect(response.status).toBe(200);
    const credits = await CreditResource.listAll(auth);
    expect(credits.map((c) => c.invoiceOrLineItemId)).toContain("plink_alive");
  });

  it("lists the catalog with INR prices", async () => {
    const workspace = await WorkspaceFactory.basic();
    const { workspace: ws } = await createPrivateApiMockRequest({
      method: "GET",
      role: "admin",
      workspace,
    });

    const response = await honoApp.request(
      `/api/w/${ws.sId}/credit-packs/purchase`
    );

    expect(response.status).toBe(200);
    const body = await response.json();
    expect(body.packs).toHaveLength(2);
    expect(body.packs[0]).toMatchObject({
      code: "PRO_PACK_30",
      amountInrPaise: 249_900,
      creditMicroUsd: 30_000_000,
    });
  });
});

describe("GET /api/w/:wId/credit-packs/status", () => {
  it("reports a pending purchase by payment id and 404s when the row is gone", async () => {
    const workspace = await WorkspaceFactory.basic();
    const { workspace: ws } = await createPrivateApiMockRequest({
      method: "GET",
      role: "admin",
      workspace,
    });
    const auth = await Authenticator.internalAdminForWorkspace(ws.sId);
    const credit = await CreditResource.makeNew(auth, {
      type: "committed",
      initialAmountMicroUsd: 30_000_000,
      consumedAmountMicroUsd: 0,
      invoiceOrLineItemId: "plink_status_test",
    });

    const pending = await honoApp.request(
      `/api/w/${ws.sId}/credit-packs/status?paymentId=plink_status_test`
    );
    expect(pending.status).toBe(200);
    expect((await pending.json()).status).toBe("pending");

    await credit.start(auth);
    const active = await honoApp.request(
      `/api/w/${ws.sId}/credit-packs/status?paymentId=plink_status_test`
    );
    expect((await active.json()).status).toBe("active");

    await credit.delete(auth);
    const gone = await honoApp.request(
      `/api/w/${ws.sId}/credit-packs/status?paymentId=plink_status_test`
    );
    expect(gone.status).toBe(404);
  });
});
