import { Authenticator } from "@app/lib/auth";
import { WhatsAppGraphClient } from "@app/lib/whatsapp/client";
import {
  addWhatsAppPhoneBinding,
  applyWhatsAppStop,
  makeWhatsAppStopListGate,
} from "@app/lib/whatsapp/phone_bindings";
import { GroupFactory } from "@app/tests/utils/GroupFactory";
import { MembershipFactory } from "@app/tests/utils/MembershipFactory";
import { UserFactory } from "@app/tests/utils/UserFactory";
import { WorkspaceFactory } from "@app/tests/utils/WorkspaceFactory";
import type { WorkspaceType } from "@app/types/user";
import { afterEach, describe, expect, it, vi } from "vitest";

/**
 * The STOP refusal proven THROUGH WA-1's send boundary (ticket #460
 * acceptance: "proven through the boundary, not just the record"): the
 * WhatsAppGraphClient is constructed with the REAL STOP-list gate backed by
 * the Phone Binding store; only the Graph HTTP edge is mocked. A STOP-ed
 * number must be refused with the typed `stop_listed` error before any
 * HTTP call; a live number must pass the gate and reach Meta in the "+"
 * form.
 */

// An in-memory monthly cap for the boundary's second gate (the real
// per-workspace ledger is the send ticket's, WA-5).
function unlimitedCap() {
  return {
    limit: 1_000_000,
    currentCount: async () => 0,
    recordAcceptedSend: async () => {},
  };
}

function makeClient(gates: {
  featureEnabled: boolean;
  isStopListed: (phone: string) => Promise<boolean>;
}) {
  return new WhatsAppGraphClient(
    { wabaId: "waba", phoneNumberId: "pnid", accessToken: "token" },
    { ...gates, monthlyCap: unlimitedCap() }
  );
}

describe("makeWhatsAppStopListGate (the store-backed gate)", () => {
  it("refuses a number once STOP landed, by bare stored form", async () => {
    const { adminAuth, member, workspace } = await makeWorkspaceWithUsers();
    await addAndStop(adminAuth, workspace, member.sId);

    const isStopListed = await makeWhatsAppStopListGate(workspace);

    expect(await isStopListed("919876543210")).toBe(true);
  });

  it("passes a bound-not-stopped number and an unknown number", async () => {
    const { adminAuth, member, workspace } = await makeWorkspaceWithUsers();
    await addWhatsAppPhoneBinding(adminAuth, {
      userId: member.sId,
      phoneNumber: "919876543210",
      consentSource: "admin_attestation",
    });

    const isStopListed = await makeWhatsAppStopListGate(workspace);

    expect(await isStopListed("919876543210")).toBe(false);
    expect(await isStopListed("910000000000")).toBe(false);
  });
});

describe("STOP refusal through the WhatsAppGraphClient boundary", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it("refuses a STOP-ed number with the typed stop_listed error and NO HTTP call", async () => {
    const { adminAuth, member, workspace } = await makeWorkspaceWithUsers();
    await addAndStop(adminAuth, workspace, member.sId);

    const fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);

    const client = makeClient({
      featureEnabled: true,
      isStopListed: await makeWhatsAppStopListGate(workspace),
    });

    const result = await client.sendTextMessage({
      to: "+919876543210",
      body: "Your task is due",
    });

    expect(result.isErr()).toBe(true);
    if (result.isOk()) {
      return;
    }
    expect(result.error.kind).toBe("stop_listed");
    if (result.error.kind === "stop_listed") {
      expect(result.error.phone).toBe("919876543210");
    }
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("refuses a STOP-ed number even when the caller passes a presentation-separated form", async () => {
    const { adminAuth, member, workspace } = await makeWorkspaceWithUsers();
    await addAndStop(adminAuth, workspace, member.sId);

    const client = makeClient({
      featureEnabled: true,
      isStopListed: await makeWhatsAppStopListGate(workspace),
    });

    const result = await client.sendTextMessage({
      to: "+91 98765 43210",
      body: "Your task is due",
    });

    expect(result.isErr()).toBe(true);
    if (result.isErr() && result.error.kind === "stop_listed") {
      expect(result.error.phone).toBe("919876543210");
    } else {
      expect.unreachable("expected a stop_listed refusal");
    }
  });

  it("lets a live number through the gate — Meta receives the '+' form (request shape)", async () => {
    const { adminAuth, member, workspace } = await makeWorkspaceWithUsers();
    await addWhatsAppPhoneBinding(adminAuth, {
      userId: member.sId,
      phoneNumber: "919876543210",
      consentSource: "admin_attestation",
    });

    const fetchMock = vi.fn(async () =>
      Response.json({ messages: [{ id: "wamid_test_1" }] })
    );
    vi.stubGlobal("fetch", fetchMock);

    const client = makeClient({
      featureEnabled: true,
      isStopListed: await makeWhatsAppStopListGate(workspace),
    });

    const result = await client.sendTextMessage({
      to: "919876543210",
      body: "Your task is due",
    });

    expect(result.isOk()).toBe(true);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    const call = fetchMock.mock.calls[0] as unknown as
      | [string, { body: string }]
      | undefined;
    if (!call) {
      throw new Error("fetch was not called");
    }
    const payload = JSON.parse(call[1].body) as { to: string };
    expect(payload.to).toBe("+919876543210");
  });
});

// ─── helpers ─────────────────────────────────────────────────────────────────

async function addAndStop(
  adminAuth: Authenticator,
  workspace: WorkspaceType,
  memberSId: string
): Promise<void> {
  const added = await addWhatsAppPhoneBinding(adminAuth, {
    userId: memberSId,
    phoneNumber: "919876543210",
    consentSource: "admin_attestation",
  });
  expect(added.isOk()).toBe(true);
  const applied = await applyWhatsAppStop({
    workspace: { sId: workspace.sId, id: workspace.id },
    waId: "919876543210",
    source: "stop_inbound",
  });
  expect(applied).toBe(true);
}

async function makeWorkspaceWithUsers(): Promise<{
  workspace: WorkspaceType;
  adminAuth: Authenticator;
  member: Awaited<ReturnType<typeof UserFactory.basic>>;
}> {
  const workspace = await WorkspaceFactory.basic();
  await GroupFactory.defaults(workspace);

  const admin = await UserFactory.basic();
  await MembershipFactory.associate(workspace, admin, { role: "admin" });
  const adminAuth = await Authenticator.fromUserIdAndWorkspaceId(
    admin.sId,
    workspace.sId
  );

  const member = await UserFactory.basic();
  await MembershipFactory.associate(workspace, member, { role: "user" });

  return { workspace, adminAuth, member };
}
