import { Authenticator } from "@app/lib/auth";
import { MembershipResource } from "@app/lib/resources/membership_resource";
import { WhatsAppConnectionResource } from "@app/lib/resources/whatsapp_connection_resource";
import { WhatsAppPhoneBindingResource } from "@app/lib/resources/whatsapp_phone_binding_resource";
import { WhatsAppSendLedgerResource } from "@app/lib/resources/whatsapp_send_ledger_resource";
import {
  addWhatsAppPhoneBinding,
  setWhatsAppToggleForCurrentUser,
} from "@app/lib/whatsapp/phone_bindings";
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
import {
  sentTemplateParams,
  stubWhatsAppGraphFetch,
} from "@app/tests/utils/whatsapp_test_utils";
import { afterEach, describe, expect, it, vi } from "vitest";

// The OAuth token hop resolves through the core API (unreachable in tests):
// the seam under test is the send path, so the token resolver is mocked and
// the GRAPH HTTP edge is mocked — the request-shape assertions ride the
// stubbed fetch (the client.test.ts precedent).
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
 * targeting rule (consented + not-muted + not-STOP-ed + not-131026-flagged
 * + still a workspace member, with the first send as the verification
 * send), the dedupe keys and the skip reasons all proven through the
 * service.
 */

const BINDING_PHONE = "919876543210";

async function makeWhatsAppReadyWorkspace(): Promise<{
  adminAuth: Authenticator;
  memberAuth: Authenticator;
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
  const memberAuth = await Authenticator.fromUserIdAndWorkspaceId(
    member.sId,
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
  return { adminAuth, memberAuth, member, workspace };
}

/** Add the member's Phone Binding with the given consent source (null = pending). */
async function addMemberBinding(
  adminAuth: Authenticator,
  member: { sId: string },
  consentSource: "admin_attestation" | null = "admin_attestation"
) {
  const added = await addWhatsAppPhoneBinding(adminAuth, {
    userId: member.sId,
    phoneNumber: BINDING_PHONE,
    consentSource,
  });
  expect(added.isOk()).toBe(true);
}

async function fetchMemberBinding(
  workspaceModelId: number,
  userModelId: number
) {
  const binding =
    await WhatsAppPhoneBindingResource.fetchByUserAndWorkspaceModelIds(
      workspaceModelId,
      userModelId
    );
  expect(binding).not.toBeNull();
  if (!binding) {
    throw new Error("expected the member's Phone Binding");
  }
  return binding;
}

describe("resolveSendableBindingForUser (the targeting rule)", () => {
  it("passes a consented live binding — including a never-verified one (the verification send)", async () => {
    const { adminAuth, member, workspace } = await makeWhatsAppReadyWorkspace();
    await addMemberBinding(adminAuth, member);

    const targeting = await resolveSendableBindingForUser(
      workspace.id,
      member.id
    );
    expect(targeting.isOk()).toBe(true);
    if (targeting.isOk()) {
      // Not yet verified — the NEXT send is this binding's verification send.
      expect(targeting.value.verifiedAt).toBeNull();
    }
  });

  it("skips no_binding for users without a binding", async () => {
    const { member, workspace } = await makeWhatsAppReadyWorkspace();
    const result = await resolveSendableBindingForUser(workspace.id, member.id);
    expect(result.isErr() && result.error.skipReason === "no_binding").toBe(
      true
    );
  });

  it("skips consent_pending while the teammate has not consented", async () => {
    const { adminAuth, member, workspace } = await makeWhatsAppReadyWorkspace();
    await addMemberBinding(adminAuth, member, null);

    const targeting = await resolveSendableBindingForUser(
      workspace.id,
      member.id
    );
    expect(
      targeting.isErr() && targeting.error.skipReason === "consent_pending"
    ).toBe(true);
  });

  it("skips muted_by_user for a consented binding whose toggle is off", async () => {
    const { adminAuth, member, workspace } = await makeWhatsAppReadyWorkspace();
    await addMemberBinding(adminAuth, member);
    const binding = await fetchMemberBinding(workspace.id, member.id);
    await binding.setConsentState({
      state: "granted",
      source: "admin_attestation",
      whatsappEnabled: false,
    });

    const targeting = await resolveSendableBindingForUser(
      workspace.id,
      member.id
    );
    expect(
      targeting.isErr() && targeting.error.skipReason === "muted_by_user"
    ).toBe(true);
  });

  it("skips consent_revoked once the teammate turns their WhatsApp toggle off", async () => {
    const { adminAuth, member, memberAuth, workspace } =
      await makeWhatsAppReadyWorkspace();
    await addMemberBinding(adminAuth, member);
    // The per-user toggle is the Consent control: OFF revokes consent.
    const toggled = await setWhatsAppToggleForCurrentUser(memberAuth, {
      enabled: false,
    });
    expect(toggled.isOk() && toggled.value.consentState === "revoked").toBe(
      true
    );

    const targeting = await resolveSendableBindingForUser(
      workspace.id,
      member.id
    );
    expect(
      targeting.isErr() && targeting.error.skipReason === "consent_revoked"
    ).toBe(true);
  });

  it("skips stop_listed once the teammate sent STOP", async () => {
    const { adminAuth, member, workspace } = await makeWhatsAppReadyWorkspace();
    await addMemberBinding(adminAuth, member);
    await (await fetchMemberBinding(workspace.id, member.id)).recordStop({
      source: "stop_inbound",
    });

    const targeting = await resolveSendableBindingForUser(
      workspace.id,
      member.id
    );
    expect(
      targeting.isErr() && targeting.error.skipReason === "stop_listed"
    ).toBe(true);
  });

  it("skips delivery_previously_failed on a 131026 flag, but not on a 131047 flag", async () => {
    const { adminAuth, member, workspace } = await makeWhatsAppReadyWorkspace();
    await addMemberBinding(adminAuth, member);
    const binding = await fetchMemberBinding(workspace.id, member.id);

    await binding.recordDeliveryFailure({ code: 131_026, message: "x" });
    const notOnWhatsApp = await resolveSendableBindingForUser(
      workspace.id,
      member.id
    );
    expect(
      notOnWhatsApp.isErr() &&
        notOnWhatsApp.error.skipReason === "delivery_previously_failed"
    ).toBe(true);

    // A 131047 flag does NOT block: that class is the free-form window
    // expiry (irrelevant to template sends) — the number itself is fine.
    await binding.recordDeliveryFailure({ code: 131_047, message: "x" });
    const windowExpired = await resolveSendableBindingForUser(
      workspace.id,
      member.id
    );
    expect(windowExpired.isOk()).toBe(true);
  });

  it("skips no_membership for a teammate removed from the workspace — their binding outlives the revoke", async () => {
    const { adminAuth, member, workspace } = await makeWhatsAppReadyWorkspace();
    await addMemberBinding(adminAuth, member);

    // Removing the teammate ends the membership; the Phone Binding row and
    // its granted consent are untouched by the revoke.
    const revoked = await MembershipResource.revokeMembership({
      user: member,
      workspace,
    });
    expect(revoked.isOk()).toBe(true);

    const targeting = await resolveSendableBindingForUser(
      workspace.id,
      member.id
    );
    expect(
      targeting.isErr() && targeting.error.skipReason === "no_membership"
    ).toBe(true);
  });
});

describe("sendWhatsAppTemplateToUserNow", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it("sends through the real gates and records a full ledger row", async () => {
    const { adminAuth, member, workspace } = await makeWhatsAppReadyWorkspace();
    await addMemberBinding(adminAuth, member);

    const { requests } = stubWhatsAppGraphFetch({
      messages: [{ id: "wamid_svc_1" }],
    });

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

    const ledger = await WhatsAppSendLedgerResource.listForWorkspaceModelId(
      workspace.id
    );
    expect(ledger).toHaveLength(1);
    expect(ledger[0]?.kind).toBe("task_assignment");
    expect(ledger[0]?.dedupeKey).toBe(`task-assigned-x-${member.id}`);
    expect(ledger[0]?.recipientPhone).toBe(BINDING_PHONE);
    expect(ledger[0]?.templateName).toBe("task_assigned");

    // Meta received the "+" form.
    expect(requests[0]?.url).toContain("/pnid_1/messages");
    expect(sentTemplateParams(requests)).toEqual([
      "Prepare tender response",
      "Fri, 20 Nov, 5:00 PM",
    ]);
  });

  it("collapses whitespace in every template parameter (Meta rejects newlines — error 132000)", async () => {
    const { adminAuth, member } = await makeWhatsAppReadyWorkspace();
    await addMemberBinding(adminAuth, member);

    const { requests } = stubWhatsAppGraphFetch();

    const outcome = await sendWhatsAppTemplateToUserNow({
      auth: adminAuth,
      userIdModelId: member.id,
      kind: "agent_tool_document_request",
      templateName: "document_request",
      bodyParams: [
        "the GST\ncertificate",
        "tender\tIREPS/2026/041",
        "Fri, 20 Nov",
      ],
    });
    expect(outcome.outcome).toBe("sent");

    expect(sentTemplateParams(requests)).toEqual([
      "the GST certificate",
      "tender IREPS/2026/041",
      "Fri, 20 Nov",
    ]);
  });

  it("refuses a duplicate dedupe key without any HTTP call", async () => {
    const { adminAuth, member } = await makeWhatsAppReadyWorkspace();
    await addMemberBinding(adminAuth, member);

    const { fetchMock } = stubWhatsAppGraphFetch({
      messages: [{ id: "wamid_svc_2" }],
    });

    const key = `dup-${member.id}`;
    const send = () =>
      sendWhatsAppTemplateToUserNow({
        auth: adminAuth,
        userIdModelId: member.id,
        kind: "task_assignment",
        templateName: "task_assigned",
        bodyParams: ["Prepare tender response", "Fri, 20 Nov, 5:00 PM"],
        dedupeKey: key,
      });
    const first = await send();
    expect(first.outcome).toBe("sent");

    const second = await send();
    expect(
      second.outcome === "skipped" && second.reason === "duplicate_send"
    ).toBe(true);
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("sends with a near-full ledger (the cap is a limit, not a ban); the exhausted refusal is proven at the boundary (send_ledger.db.test.ts)", async () => {
    const { adminAuth, member, workspace } = await makeWhatsAppReadyWorkspace();
    await addMemberBinding(adminAuth, member);

    const { requests } = stubWhatsAppGraphFetch({
      messages: [{ id: "wamid_svc_3" }],
    });

    for (let i = 0; i < 3; i++) {
      await WhatsAppSendLedgerResource.recordAcceptedSendForWorkspaceModelId({
        workspaceModelId: workspace.id,
        wamid: `wamid_fill_${i}`,
        kind: "due_digest",
        templateName: "task_digest",
        language: "en",
        bindingIdModelId: null,
        recipientPhone: BINDING_PHONE,
        dedupeKey: null,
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
    expect(requests).toHaveLength(1);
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

    const { fetchMock } = stubWhatsAppGraphFetch();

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

    const { fetchMock } = stubWhatsAppGraphFetch();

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

  it("skips without an HTTP call for a teammate removed from the workspace", async () => {
    const { adminAuth, member, workspace } = await makeWhatsAppReadyWorkspace();
    await addMemberBinding(adminAuth, member);
    await MembershipResource.revokeMembership({ user: member, workspace });

    const { fetchMock } = stubWhatsAppGraphFetch();

    const outcome = await sendWhatsAppTemplateToUserNow({
      auth: adminAuth,
      userIdModelId: member.id,
      kind: "task_assignment",
      templateName: "task_assigned",
      bodyParams: ["Prepare tender response", "Fri, 20 Nov, 5:00 PM"],
    });
    expect(
      outcome.outcome === "skipped" && outcome.reason === "no_membership"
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
