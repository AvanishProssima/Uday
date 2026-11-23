import { Authenticator } from "@app/lib/auth";
import { WhatsAppSendLedgerModel } from "@app/lib/resources/storage/models/whatsapp_send_ledger";
import { WhatsAppSendLedgerResource } from "@app/lib/resources/whatsapp_send_ledger_resource";
import { GroupFactory } from "@app/tests/utils/GroupFactory";
import { MembershipFactory } from "@app/tests/utils/MembershipFactory";
import { UserFactory } from "@app/tests/utils/UserFactory";
import { WorkspaceFactory } from "@app/tests/utils/WorkspaceFactory";
import { afterEach, describe, expect, it, vi } from "vitest";

import { WhatsAppGraphClient } from "./client";
import {
  getWhatsAppMonthlyCapState,
  makeWhatsAppMonthlyCapGate,
  WHATSAPP_BILLING_POINTER_TEXT,
  WHATSAPP_MONTHLY_SEND_CAP_DEFAULT,
} from "./send_ledger";

/**
 * The monthly send cap backed by the REAL ledger (ticket #461, scope (e)):
 * WA-1's boundary interface now has its store. The cap window is the IST
 * calendar month; the gate refuses BEFORE any HTTP call when exhausted; the
 * ledger consumes delivery-receipt pricing (probe amendment 6).
 */

async function makeWorkspace(): Promise<{
  workspace: Awaited<ReturnType<typeof WorkspaceFactory.basic>>;
  auth: Authenticator;
  workspaceModelId: number;
}> {
  const workspace = await WorkspaceFactory.basic();
  await GroupFactory.defaults(workspace);
  const admin = await UserFactory.basic();
  await MembershipFactory.associate(workspace, admin, { role: "admin" });
  const auth = await Authenticator.fromUserIdAndWorkspaceId(
    admin.sId,
    workspace.sId
  );
  return { workspace, auth, workspaceModelId: workspace.id };
}

async function recordSend(
  workspaceModelId: number,
  overrides: Partial<{ createdAt: Date; dedupeKey: string | null }> = {}
): Promise<void> {
  await WhatsAppSendLedgerModel.create({
    workspaceId: workspaceModelId,
    wamid: `wamid_${Math.random().toString(36).slice(2)}`,
    kind: "due_sweep_24h",
    recipientPhone: "919876543210",
    dedupeKey: overrides.dedupeKey ?? null,
    ...(overrides.createdAt ? { createdAt: overrides.createdAt } : {}),
  });
}

describe("makeWhatsAppMonthlyCapGate", () => {
  it("counts only accepted sends inside the current IST month", async () => {
    const { workspaceModelId } = await makeWorkspace();

    // Two sends this month, one LAST month (backdated past the IST month
    // start) — only the current-month rows count.
    await recordSend(workspaceModelId);
    await recordSend(workspaceModelId);
    await recordSend(workspaceModelId, {
      createdAt: new Date("2026-10-01T10:00:00.000Z"),
    });

    const gate = await makeWhatsAppMonthlyCapGate(workspaceModelId);
    await expect(gate.currentCount()).resolves.toBe(2);
  });

  it("records accepted sends (count grows; the row carries the send)", async () => {
    const { workspaceModelId } = await makeWorkspace();
    const gate = await makeWhatsAppMonthlyCapGate(workspaceModelId);
    expect(await gate.currentCount()).toBe(0);

    await gate.recordAcceptedSend({
      wamid: "wamid_gate_0",
      toField: "+919876543210",
      phoneStored: "919876543210",
      templateName: "task_digest",
      language: "en",
    });

    expect(await gate.currentCount()).toBe(1);
    const rows = await WhatsAppSendLedgerModel.findAll({
      where: { workspaceId: workspaceModelId },
    });
    expect(rows).toHaveLength(1);
    expect(rows[0]?.wamid).toBe("wamid_gate_0");
  });

  it("exposes the default limit when no config override is staged", async () => {
    const { workspaceModelId } = await makeWorkspace();
    const gate = await makeWhatsAppMonthlyCapGate(workspaceModelId);
    expect(gate.limit).toBe(WHATSAPP_MONTHLY_SEND_CAP_DEFAULT);
  });
});

describe("getWhatsAppMonthlyCapState (the admin surface read)", () => {
  it("reports limit + usedThisMonth", async () => {
    const { workspaceModelId } = await makeWorkspace();
    await recordSend(workspaceModelId);
    await recordSend(workspaceModelId);

    const state = await getWhatsAppMonthlyCapState(workspaceModelId);
    expect(state.limit).toBe(WHATSAPP_MONTHLY_SEND_CAP_DEFAULT);
    expect(state.usedThisMonth).toBe(2);
  });
});

describe("the cap refusal THROUGH the WA-1 boundary", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it("refuses monthly_cap_exhausted with NO HTTP call when the ledger is full", async () => {
    const { workspaceModelId } = await makeWorkspace();

    // A small explicit limit keeps the fixture cheap: two sends fill it.
    const LIMIT = 2;
    await recordSend(workspaceModelId);
    await recordSend(workspaceModelId);

    const fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);

    const gate = await makeWhatsAppMonthlyCapGate(workspaceModelId, {
      limit: LIMIT,
    });
    const client = new WhatsAppGraphClient(
      { wabaId: "waba", phoneNumberId: "pnid", accessToken: "token" },
      {
        featureEnabled: true,
        isStopListed: async () => false,
        monthlyCap: gate,
      }
    );

    const result = await client.sendTemplateMessage({
      to: "919876543210",
      templateName: "task_assigned",
      language: "en",
      bodyParams: ["Prepare tender response", "Fri, 20 Nov, 5:00 PM"],
    });

    expect(result.isErr()).toBe(true);
    if (result.isErr() && result.error.kind === "monthly_cap_exhausted") {
      expect(result.error.limit).toBe(LIMIT);
    } else {
      expect.unreachable("expected a monthly_cap_exhausted refusal");
    }
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("an accepted send under the limit records a full ledger row through the gate", async () => {
    const { workspaceModelId } = await makeWorkspace();

    const fetchMock = vi.fn(async () =>
      Response.json({ messages: [{ id: "wamid_gate_1" }] })
    );
    vi.stubGlobal("fetch", fetchMock);

    const gate = await makeWhatsAppMonthlyCapGate(workspaceModelId, {
      limit: 10,
      kind: "task_assignment",
      bindingIdModelId: 42,
      dedupeKey: "task-assigned-11-12",
    });
    const client = new WhatsAppGraphClient(
      { wabaId: "waba", phoneNumberId: "pnid", accessToken: "token" },
      {
        featureEnabled: true,
        isStopListed: async () => false,
        monthlyCap: gate,
      }
    );

    const result = await client.sendTemplateMessage({
      to: "919876543210",
      templateName: "task_assigned",
      language: "en",
      bodyParams: ["Prepare tender response", "Fri, 20 Nov, 5:00 PM"],
    });
    expect(result.isOk()).toBe(true);

    const rows = await WhatsAppSendLedgerModel.findAll({
      where: { workspaceId: workspaceModelId },
    });
    expect(rows).toHaveLength(1);
    expect(rows[0]?.wamid).toBe("wamid_gate_1");
    expect(rows[0]?.kind).toBe("task_assignment");
    expect(rows[0]?.templateName).toBe("task_assigned");
    expect(rows[0]?.language).toBe("en");
    expect(rows[0]?.bindingId).toBe(42);
    expect(rows[0]?.dedupeKey).toBe("task-assigned-11-12");
    expect(rows[0]?.recipientPhone).toBe("919876543210");
    expect(rows[0]?.status).toBe("accepted");
  });
});

describe("fire-once dedupe keys", () => {
  it("fetchForDedupeKey finds a recorded send and null otherwise", async () => {
    const { workspaceModelId } = await makeWorkspace();
    await recordSend(workspaceModelId, { dedupeKey: "task-assigned-1-2" });

    const found = await WhatsAppSendLedgerResource.fetchForDedupeKey({
      workspaceModelId,
      dedupeKey: "task-assigned-1-2",
    });
    expect(found).not.toBeNull();

    const missing = await WhatsAppSendLedgerResource.fetchForDedupeKey({
      workspaceModelId,
      dedupeKey: "task-assigned-3-4",
    });
    expect(missing).toBeNull();
  });

  it("rejects a second row with the same (workspace, dedupeKey)", async () => {
    const { auth } = await makeWorkspace();
    const first = await WhatsAppSendLedgerResource.makeNew(auth, {
      wamid: "wamid_a",
      kind: "task_assignment",
      recipientPhone: "919876543210",
      dedupeKey: "task-assigned-7-8",
    });
    expect(first.isOk()).toBe(true);

    const second = await WhatsAppSendLedgerResource.makeNew(auth, {
      wamid: "wamid_b",
      kind: "task_assignment",
      recipientPhone: "919876543210",
      dedupeKey: "task-assigned-7-8",
    });
    expect(second.isErr()).toBe(true);
  });
});

describe("delivery-receipt correlation (probe amendment 6)", () => {
  it("records status + pricing onto the row minted at acceptance", async () => {
    const { auth } = await makeWorkspace();
    const created = await WhatsAppSendLedgerResource.makeNew(auth, {
      wamid: "wamid_receipt_1",
      kind: "due_digest",
      templateName: "task_digest",
      language: "en",
      recipientPhone: "919876543210",
    });
    expect(created.isOk()).toBe(true);
    expect(created.isOk()).toBe(true);
    const row = created.isOk() ? created.value : null;
    expect(row).not.toBeNull();

    const fetched =
      await WhatsAppSendLedgerResource.fetchByWamid("wamid_receipt_1");
    expect(fetched?.id).toBe(row?.id);
    expect(fetched).not.toBeNull();

    await fetched!.recordDeliveryStatus({
      status: "delivered",
      pricing: { billable: true, pricingModel: "CBP", category: "utility" },
    });

    const after =
      await WhatsAppSendLedgerResource.fetchByWamid("wamid_receipt_1");
    expect(after?.status).toBe("delivered");
    expect(after?.pricingBillable).toBe(true);
    expect(after?.pricingModel).toBe("CBP");
    expect(after?.pricingCategory).toBe("utility");
  });

  it("records the failure code on a failed receipt", async () => {
    const { auth } = await makeWorkspace();
    await WhatsAppSendLedgerResource.makeNew(auth, {
      wamid: "wamid_receipt_2",
      kind: "task_assignment",
      recipientPhone: "919876543210",
    });
    const row =
      await WhatsAppSendLedgerResource.fetchByWamid("wamid_receipt_2");
    await row!.recordDeliveryStatus({
      status: "failed",
      errorCode: 131_047,
    });
    const after =
      await WhatsAppSendLedgerResource.fetchByWamid("wamid_receipt_2");
    expect(after?.status).toBe("failed");
    expect(after?.statusErrorCode).toBe(131_047);
  });

  it("the billing pointer names Meta as the billing owner (scope (e))", () => {
    expect(WHATSAPP_BILLING_POINTER_TEXT).toMatch(/Meta/i);
    expect(WHATSAPP_BILLING_POINTER_TEXT.toLowerCase()).toContain("billing");
  });
});
