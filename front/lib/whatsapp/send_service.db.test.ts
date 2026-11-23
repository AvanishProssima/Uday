import { Authenticator } from "@app/lib/auth";
import { WhatsAppPhoneBindingModel } from "@app/lib/resources/storage/models/whatsapp_phone_binding";
import { WhatsAppSendLedgerModel } from "@app/lib/resources/storage/models/whatsapp_send_ledger";
import { WhatsAppConnectionResource } from "@app/lib/resources/whatsapp_connection_resource";
import { addWhatsAppPhoneBinding } from "@app/lib/whatsapp/phone_bindings";
import {
  formatWhatsAppDigestParam,
  resolveSendableBindingForUser,
  sendWhatsAppTemplateToUserNow,
} from "@app/lib/whatsapp/send_service";
import { FeatureFlagFactory } from "@app/tests/utils/FeatureFlagFactory";
import { GroupFactory } from "@app/tests/utils/GroupFactory";
import { MembershipFactory } from "@app/tests/utils/MembershipFactory";
import { UserFactory } from "@app/tests/utils/UserFactory";
import { WorkspaceFactory } from "@app/tests/utils/WorkspaceFactory";
import { afterEach, describe, expect, it, vi } from "vitest";

// The OAuth token hop resolves through the core API (unreachable in tests):
// the seam under test is the send path, so the token resolver is mocked and
// the GRAPH HTTP edge is mocked — the request-shape assertions ride the
// mocked fetch (the client.test.ts precedent).
vi.mock("@app/types/oauth/oauth_api", async (importOriginal) => {
  const actual =
    await importOriginal<typeof import("@app/types/oauth/oauth_api")>();
  const { Err, Ok } = await import("@app/types/shared/result");
  class FakeOAuthAPI {
    async getAccessToken(params: { connectionId: string }) {
      if (params.connectionId === "con_missing") {
        return new Err({ type: "oauth_connection_not_found", message: "x" });
      }
      return new Ok({ access_token: "test-access-token" });
    }
  }
  return { ...actual, OAuthAPI: FakeOAuthAPI };
});

/**
 * The send service (ticket #461): the composition layer with the REAL
 * ledger/STOP/targeting gates and only the HTTP edges mocked — the
 * targeting rule (consent + not-muted + not-STOP-ed + not-131026-flagged,
 * with the first send as the verification send), the dedupe keys and the
 * skip reasons all proven through the service.
 */

async function makeWhatsAppReadyWorkspace(): Promise<{
  adminAuth: Authenticator;
  member: Awaited<ReturnType<typeof UserFactory.basic>>;
  workspace: Awaited<ReturnType<typeof WorkspaceFactory.basic>>;
}> {
  const workspace = await WorkspaceFactory.basic();
  await GroupFactory.defaults(workspace);
  const admin = await UserFactory.basic();
  const member = await UserFactory.basic();
  await MembershipFactory.associate(workspace, admin, { role: "admin" });
  await MembershipFactory.associate(workspace, member, { role: "user" });
  const adminAuth = await Authenticator.fromUserIdAndWorkspaceId(
    admin.sId,
    workspace.sId
  );
  await FeatureFlagFactory.basic(adminAuth, "whatsapp_integration");
  await WhatsAppConnectionResource.makeNew(adminAuth, {
    wabaId: "waba_1",
    phoneNumberId: "pnid_1",
    displayPhoneNumber: "+1 555-168-4515",
    verifiedName: "Prossima Test",
    oauthConnectionId: "con_test_1",
    catalogState: [],
  });
  return { adminAuth, member, workspace };
}

async function soleBindingUserId(workspaceModelId: number): Promise<number> {
  const row = await WhatsAppPhoneBindingModel.findOne({
    where: { workspaceId: workspaceModelId },
  });
  return row?.userId ?? -1;
}

describe("resolveSendableBindingForUser (the targeting rule)", () => {
  it("passes a consented live binding — including a never-verified one (the verification send)", async () => {
    const { adminAuth, member, workspace } = await makeWhatsAppReadyWorkspace();
    await addWhatsAppPhoneBinding(adminAuth, {
      userId: member.sId,
      phoneNumber: "919876543210",
      consentSource: "admin_attestation",
    });

    const targeting = await resolveSendableBindingForUser(
      workspace.id,
      await soleBindingUserId(workspace.id)
    );
    expect(targeting.isOk()).toBe(true);
    if (targeting.isOk()) {
      // Not yet verified — the NEXT send is this binding's verification send.
      expect(targeting.value.verifiedAt).toBeNull();
    }
  });

  it("skips with a reason for pending consent, mute, STOP and 131026 flags", async () => {
    const { adminAuth, member, workspace } = await makeWhatsAppReadyWorkspace();
    const added = await addWhatsAppPhoneBinding(adminAuth, {
      userId: member.sId,
      phoneNumber: "919876543210",
      consentSource: null, // pending
    });
    expect(added.isOk()).toBe(true);
    const userId = await soleBindingUserId(workspace.id);

    const pending = await resolveSendableBindingForUser(workspace.id, userId);
    expect(
      pending.isErr() && pending.error.skipReason === "consent_pending"
    ).toBe(true);

    // Muted: grant consent (the binding row already exists — flip its
    // consent through the same transition the toggle uses), then mute.
    const row = await WhatsAppPhoneBindingModel.findOne({
      where: { workspaceId: workspace.id },
    });
    await row!.update({ consentState: "granted", whatsappEnabled: true });
    await row!.update({ whatsappEnabled: false });
    const muted = await resolveSendableBindingForUser(workspace.id, userId);
    expect(muted.isErr() && muted.error.skipReason === "muted_by_user").toBe(
      true
    );

    // STOP-ed:
    await row!.update({ whatsappEnabled: true, stoppedAt: new Date() });
    const stopped = await resolveSendableBindingForUser(workspace.id, userId);
    expect(stopped.isErr() && stopped.error.skipReason === "stop_listed").toBe(
      true
    );

    // 131026-flagged (restore consent, flag the delivery failure):
    await row!.update({ stoppedAt: null, lastDeliveryErrorCode: 131_026 });
    const flagged = await resolveSendableBindingForUser(workspace.id, userId);
    expect(
      flagged.isErr() &&
        flagged.error.skipReason === "delivery_previously_failed"
    ).toBe(true);

    // A 131047 flag does NOT block (the number itself is fine — that class
    // is the free-form window expiry, irrelevant to template sends):
    await row!.update({ lastDeliveryErrorCode: 131_047 });
    const windowFlagged = await resolveSendableBindingForUser(
      workspace.id,
      userId
    );
    expect(windowFlagged.isOk()).toBe(true);
  });

  it("skips no_binding for users without a binding", async () => {
    const { member, workspace } = await makeWhatsAppReadyWorkspace();
    const result = await resolveSendableBindingForUser(workspace.id, member.id);
    expect(result.isErr() && result.error.skipReason === "no_binding").toBe(
      true
    );
  });
});

describe("sendWhatsAppTemplateToUserNow", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it("sends through the real gates and records a full ledger row", async () => {
    const { adminAuth, member, workspace } = await makeWhatsAppReadyWorkspace();
    await addWhatsAppPhoneBinding(adminAuth, {
      userId: member.sId,
      phoneNumber: "919876543210",
      consentSource: "admin_attestation",
    });

    const fetchMock = vi.fn(async () =>
      Response.json({ messages: [{ id: "wamid_svc_1" }] })
    );
    vi.stubGlobal("fetch", fetchMock);

    const outcome = await sendWhatsAppTemplateToUserNow({
      auth: adminAuth,
      userIdModelId: member.id,
      kind: "task_assignment",
      templateName: "task_assigned",
      bodyParams: ["Prepare tender response", "Fri, 20 Nov, 5:00 PM"],
      dedupeKey: `task-assigned-x-${member.id}`,
    });

    expect(outcome.outcome).toBe("sent");
    if (outcome.outcome === "sent") {
      expect(outcome.wamid).toBe("wamid_svc_1");
      // The first send is the verification send: binding not yet verified.
      expect(outcome.verified).toBe(false);
    }

    const ledger = await WhatsAppSendLedgerModel.findAll({
      where: { workspaceId: workspace.id },
    });
    expect(ledger).toHaveLength(1);
    expect(ledger[0]?.kind).toBe("task_assignment");
    expect(ledger[0]?.dedupeKey).toBe(`task-assigned-x-${member.id}`);
    expect(ledger[0]?.recipientPhone).toBe("919876543210");
    expect(ledger[0]?.templateName).toBe("task_assigned");

    // Meta received the "+" form.
    const call = fetchMock.mock.calls[0] as unknown as [
      string,
      { body: string },
    ];
    expect(JSON.parse(call[1].body).to).toBe("+919876543210");
  });

  it("refuses a duplicate dedupe key without any HTTP call", async () => {
    const { adminAuth, member } = await makeWhatsAppReadyWorkspace();
    await addWhatsAppPhoneBinding(adminAuth, {
      userId: member.sId,
      phoneNumber: "919876543210",
      consentSource: "admin_attestation",
    });

    const fetchMock = vi.fn(async () =>
      Response.json({ messages: [{ id: "wamid_svc_2" }] })
    );
    vi.stubGlobal("fetch", fetchMock);

    const key = `dup-${member.id}`;
    const first = await sendWhatsAppTemplateToUserNow({
      auth: adminAuth,
      userIdModelId: member.id,
      kind: "task_assignment",
      templateName: "task_assigned",
      bodyParams: ["Prepare tender response", "Fri, 20 Nov, 5:00 PM"],
      dedupeKey: key,
    });
    expect(first.outcome).toBe("sent");

    const second = await sendWhatsAppTemplateToUserNow({
      auth: adminAuth,
      userIdModelId: member.id,
      kind: "task_assignment",
      templateName: "task_assigned",
      bodyParams: ["Prepare tender response", "Fri, 20 Nov, 5:00 PM"],
      dedupeKey: key,
    });
    expect(
      second.outcome === "skipped" && second.reason === "duplicate_send"
    ).toBe(true);
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("sends with a near-full ledger (the cap is a limit, not a ban); the exhausted refusal is proven at the boundary (send_ledger.db.test.ts)", async () => {
    const { adminAuth, member, workspace } = await makeWhatsAppReadyWorkspace();
    await addWhatsAppPhoneBinding(adminAuth, {
      userId: member.sId,
      phoneNumber: "919876543210",
      consentSource: "admin_attestation",
    });

    const fetchMock = vi.fn(async () =>
      Response.json({ messages: [{ id: "wamid_svc_3" }] })
    );
    vi.stubGlobal("fetch", fetchMock);

    for (let i = 0; i < 3; i++) {
      await WhatsAppSendLedgerModel.create({
        workspaceId: workspace.id,
        wamid: `wamid_fill_${i}`,
        kind: "due_digest",
        recipientPhone: "919876543210",
      });
    }

    const outcome = await sendWhatsAppTemplateToUserNow({
      auth: adminAuth,
      userIdModelId: member.id,
      kind: "task_assignment",
      templateName: "task_assigned",
      bodyParams: ["Prepare tender response", "Fri, 20 Nov, 5:00 PM"],
    });
    expect(outcome.outcome).toBe("sent");
  });

  it("skips without an HTTP call when the workspace has no connection", async () => {
    const workspace = await WorkspaceFactory.basic();
    await GroupFactory.defaults(workspace);
    const admin = await UserFactory.basic();
    await MembershipFactory.associate(workspace, admin, { role: "admin" });
    const adminAuth = await Authenticator.fromUserIdAndWorkspaceId(
      admin.sId,
      workspace.sId
    );
    await FeatureFlagFactory.basic(adminAuth, "whatsapp_integration");

    const fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);

    const outcome = await sendWhatsAppTemplateToUserNow({
      auth: adminAuth,
      userIdModelId: admin.id,
      kind: "task_assignment",
      templateName: "task_assigned",
      bodyParams: ["Prepare tender response", "Fri, 20 Nov, 5:00 PM"],
    });
    expect(
      outcome.outcome === "skipped" && outcome.reason === "no_binding"
    ).toBe(true);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("skips without an HTTP call when the flag is off", async () => {
    const workspace = await WorkspaceFactory.basic();
    await GroupFactory.defaults(workspace);
    const admin = await UserFactory.basic();
    await MembershipFactory.associate(workspace, admin, { role: "admin" });
    const adminAuth = await Authenticator.fromUserIdAndWorkspaceId(
      admin.sId,
      workspace.sId
    );

    const fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);

    const outcome = await sendWhatsAppTemplateToUserNow({
      auth: adminAuth,
      userIdModelId: admin.id,
      kind: "task_assignment",
      templateName: "task_assigned",
      bodyParams: ["Prepare tender response", "Fri, 20 Nov, 5:00 PM"],
    });
    expect(
      outcome.outcome === "skipped" && outcome.reason === "feature_disabled"
    ).toBe(true);
    expect(fetchMock).not.toHaveBeenCalled();
  });
});

describe("formatWhatsAppDigestParam (the digest body parameter)", () => {
  it("formats the aggregated list with an honest overflow line", () => {
    const entries = Array.from({ length: 10 }, (_, i) => ({
      title: `Task ${i + 1}`,
      dueLabel: `Nov ${i + 1}`,
    }));
    const param = formatWhatsAppDigestParam(entries);
    const lines = param.split("; ");
    expect(lines).toHaveLength(9); // 8 entries + the overflow line
    expect(lines[8]).toContain("+2 more due soon");
    expect(lines[0]).toBe("1) Task 1 — due Nov 1");
  });

  it("bounds the parameter (and long titles) under the 1,024-char template body cap", () => {
    const longTitle = "T".repeat(500);
    const entries = [
      { title: longTitle, dueLabel: "Nov 21" },
      ...Array.from({ length: 9 }, (_, i) => ({
        title: `Task ${i + 2}`,
        dueLabel: "Nov 22",
      })),
    ];
    const param = formatWhatsAppDigestParam(entries);
    // The digest body adds ~190 static chars; 700 + 190 < 1024.
    expect(param.length).toBeLessThanOrEqual(700);
    // Long titles are truncated, not silently kept.
    expect(param).toContain("…");
  });
});
