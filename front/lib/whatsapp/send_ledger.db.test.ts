import { Authenticator } from "@app/lib/auth";
import { WhatsAppConnectionResource } from "@app/lib/resources/whatsapp_connection_resource";
import { WhatsAppSendLedgerResource } from "@app/lib/resources/whatsapp_send_ledger_resource";
import { getWhatsAppConnectionState } from "@app/lib/whatsapp/connection_service";
import { FeatureFlagFactory } from "@app/tests/utils/FeatureFlagFactory";
import { GroupFactory } from "@app/tests/utils/GroupFactory";
import { MembershipFactory } from "@app/tests/utils/MembershipFactory";
import { UserFactory } from "@app/tests/utils/UserFactory";
import { WorkspaceFactory } from "@app/tests/utils/WorkspaceFactory";
import { afterEach, describe, expect, it, vi } from "vitest";

import { WhatsAppGraphClient } from "./client";
import {
  getWhatsAppMonthlyCapState,
  makeWhatsAppMonthlyCapGate,
  WHATSAPP_MONTHLY_SEND_CAP_DEFAULT,
} from "./send_ledger";
import {
  WHATSAPP_BILLING_POINTER_TEXT,
  whatsappTargetingGuidance,
} from "./tool_text";

/**
 * The monthly send cap backed by the REAL ledger (ticket #461, scope (e)):
 * WA-1's boundary interface now has its store. The cap window is the IST
 * calendar month; the gate refuses BEFORE any HTTP call when exhausted; the
 * ledger consumes delivery-receipt pricing (probe amendment 6).
 */

const BINDING_PHONE = "919876543210";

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
  auth: Authenticator,
  overrides: Partial<{ createdAt: Date; dedupeKey: string | null }> = {}
): Promise<void> {
  const recorded = await WhatsAppSendLedgerResource.makeNew(auth, {
    wamid: `wamid_${Math.random().toString(36).slice(2)}`,
    kind: "due_sweep_24h",
    recipientPhone: BINDING_PHONE,
    dedupeKey: overrides.dedupeKey ?? null,
    ...(overrides.createdAt ? { createdAt: overrides.createdAt } : {}),
  });
  expect(recorded.isOk()).toBe(true);
}

describe("makeWhatsAppMonthlyCapGate", () => {
  it("counts only accepted sends inside the current IST month", async () => {
    const { auth, workspaceModelId } = await makeWorkspace();

    // Two sends this month, one in a past month (backdated past the IST
    // month start) — only the current-month rows count.
    await recordSend(auth);
    await recordSend(auth);
    await recordSend(auth, { createdAt: new Date("2026-10-01T10:00:00.000Z") });

    const gate = await makeWhatsAppMonthlyCapGate(workspaceModelId, {
      kind: "task_assignment",
    });
    await expect(gate.currentCount()).resolves.toBe(2);
  });

  it("records accepted sends (count grows; the row carries the send)", async () => {
    const { workspaceModelId } = await makeWorkspace();
    const gate = await makeWhatsAppMonthlyCapGate(workspaceModelId, {
      kind: "task_assignment",
      bindingIdModelId: 42,
      dedupeKey: "task-assigned-11-12",
    });
    expect(await gate.currentCount()).toBe(0);

    await gate.recordAcceptedSend({
      wamid: "wamid_gate_0",
      toField: `+${BINDING_PHONE}`,
      phoneStored: BINDING_PHONE,
      templateName: "task_digest",
      language: "en",
    });

    expect(await gate.currentCount()).toBe(1);
    const rows =
      await WhatsAppSendLedgerResource.listForWorkspaceModelId(
        workspaceModelId
      );
    expect(rows).toHaveLength(1);
    expect(rows[0]?.wamid).toBe("wamid_gate_0");
    // The per-send context bound at gate construction rides the row.
    expect(rows[0]?.kind).toBe("task_assignment");
    expect(rows[0]?.bindingId).toBe(42);
    expect(rows[0]?.dedupeKey).toBe("task-assigned-11-12");
    expect(rows[0]?.templateName).toBe("task_digest");
  });

  it("exposes the default limit when no config override is staged", async () => {
    const { workspaceModelId } = await makeWorkspace();
    const gate = await makeWhatsAppMonthlyCapGate(workspaceModelId, {
      kind: "task_assignment",
    });
    expect(gate.limit).toBe(WHATSAPP_MONTHLY_SEND_CAP_DEFAULT);
  });
});

describe("getWhatsAppMonthlyCapState (the admin surface read)", () => {
  it("reports limit + usedThisMonth", async () => {
    const { auth, workspaceModelId } = await makeWorkspace();
    await recordSend(auth);
    await recordSend(auth);

    const state = await getWhatsAppMonthlyCapState(workspaceModelId);
    expect(state.limit).toBe(WHATSAPP_MONTHLY_SEND_CAP_DEFAULT);
    expect(state.usedThisMonth).toBe(2);
  });

  it("rides the connection state the admin card reads", async () => {
    const { auth } = await makeWorkspace();
    await FeatureFlagFactory.basic(auth, "whatsapp_integration");
    await WhatsAppConnectionResource.makeNew(auth, {
      wabaId: "waba_cap",
      phoneNumberId: "pnid_cap",
      displayPhoneNumber: null,
      verifiedName: null,
      oauthConnectionId: "con_cap",
      catalogState: [],
    });

    const empty = await getWhatsAppConnectionState(auth);
    expect(empty?.monthlyCap).toEqual({
      limit: WHATSAPP_MONTHLY_SEND_CAP_DEFAULT,
      usedThisMonth: 0,
    });

    await recordSend(auth);
    const used = await getWhatsAppConnectionState(auth);
    expect(used?.monthlyCap?.usedThisMonth).toBe(1);
  });
});

describe("the cap refusal THROUGH the WA-1 boundary", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it("refuses monthly_cap_exhausted with NO HTTP call when the ledger is full", async () => {
    const { auth, workspaceModelId } = await makeWorkspace();

    // A small explicit limit keeps the fixture cheap: two sends fill it.
    const LIMIT = 2;
    await recordSend(auth);
    await recordSend(auth);

    const fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);

    const gate = await makeWhatsAppMonthlyCapGate(workspaceModelId, {
      kind: "task_assignment",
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
      to: BINDING_PHONE,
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
      to: BINDING_PHONE,
      templateName: "task_assigned",
      language: "en",
      bodyParams: ["Prepare tender response", "Fri, 20 Nov, 5:00 PM"],
    });
    expect(result.isOk()).toBe(true);

    const rows =
      await WhatsAppSendLedgerResource.listForWorkspaceModelId(
        workspaceModelId
      );
    expect(rows).toHaveLength(1);
    expect(rows[0]?.wamid).toBe("wamid_gate_1");
    expect(rows[0]?.kind).toBe("task_assignment");
    expect(rows[0]?.templateName).toBe("task_assigned");
    expect(rows[0]?.language).toBe("en");
    expect(rows[0]?.bindingId).toBe(42);
    expect(rows[0]?.dedupeKey).toBe("task-assigned-11-12");
    expect(rows[0]?.recipientPhone).toBe(BINDING_PHONE);
    expect(rows[0]?.status).toBe("accepted");
  });
});

describe("fire-once dedupe keys", () => {
  it("fetchForDedupeKey finds a recorded send and null otherwise", async () => {
    const { auth, workspaceModelId } = await makeWorkspace();
    await recordSend(auth, { dedupeKey: "task-assigned-1-2" });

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
    const send = {
      kind: "task_assignment" as const,
      recipientPhone: BINDING_PHONE,
      dedupeKey: "task-assigned-7-8",
    };
    const first = await WhatsAppSendLedgerResource.makeNew(auth, {
      wamid: "wamid_a",
      ...send,
    });
    expect(first.isOk()).toBe(true);

    const second = await WhatsAppSendLedgerResource.makeNew(auth, {
      wamid: "wamid_b",
      ...send,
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
      recipientPhone: BINDING_PHONE,
    });
    expect(created.isOk()).toBe(true);

    const fetched =
      await WhatsAppSendLedgerResource.fetchByWamid("wamid_receipt_1");
    expect(fetched?.id).toBe(created.isOk() ? created.value.id : null);
    if (fetched === null) {
      throw new Error("expected the ledger row by wamid");
    }

    await fetched.recordDeliveryStatus({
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
      recipientPhone: BINDING_PHONE,
    });
    const row =
      await WhatsAppSendLedgerResource.fetchByWamid("wamid_receipt_2");
    if (row === null) {
      throw new Error("expected the ledger row by wamid");
    }
    await row.recordDeliveryStatus({
      status: "failed",
      errorCode: 131_047,
    });
    const after =
      await WhatsAppSendLedgerResource.fetchByWamid("wamid_receipt_2");
    expect(after?.status).toBe("failed");
    expect(after?.statusErrorCode).toBe(131_047);
  });
});

describe("the billing pointer (scope (e))", () => {
  it("names Meta as the billing owner", () => {
    expect(WHATSAPP_BILLING_POINTER_TEXT).toMatch(/Meta/i);
    expect(WHATSAPP_BILLING_POINTER_TEXT.toLowerCase()).toContain("billing");
  });

  // One text, wherever it is shown: the admin card and the agent's
  // cap-exhausted guidance both carry the same pointer.
  it("is the same text the agent relays on cap exhaustion", () => {
    expect(whatsappTargetingGuidance("cap_exhausted")).toContain(
      WHATSAPP_BILLING_POINTER_TEXT
    );
  });
});
