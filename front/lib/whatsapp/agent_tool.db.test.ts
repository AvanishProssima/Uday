import { Authenticator } from "@app/lib/auth";
import { WhatsAppNotificationModel } from "@app/lib/resources/storage/models/whatsapp_notification";
import { WhatsAppSendLedgerModel } from "@app/lib/resources/storage/models/whatsapp_send_ledger";
import {
  scheduleWhatsAppReminder,
  sendWhatsAppDocumentRequest,
  whatsappTargetingGuidance,
} from "@app/lib/whatsapp/agent_tool";
import { addWhatsAppPhoneBinding } from "@app/lib/whatsapp/phone_bindings";
import { FeatureFlagFactory } from "@app/tests/utils/FeatureFlagFactory";
import { GroupFactory } from "@app/tests/utils/GroupFactory";
import { MembershipFactory } from "@app/tests/utils/MembershipFactory";
import { UserFactory } from "@app/tests/utils/UserFactory";
import { WorkspaceFactory } from "@app/tests/utils/WorkspaceFactory";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// The exact-timing launch is mocked (no temporal in tests) — its ARGUMENTS
// are the observable contract (which row, which release instant).
const reminderLaunch = vi.fn();
vi.mock("@app/temporal/whatsapp/client", () => ({
  launchWhatsAppScheduledReminderWorkflow: (...args: unknown[]) =>
    reminderLaunch(...args),
}));

vi.mock("@app/types/oauth/oauth_api", async (importOriginal) => {
  const actual =
    await importOriginal<typeof import("@app/types/oauth/oauth_api")>();
  void actual;
  const { Ok } = await import("@app/types/shared/result");
  class FakeOAuthAPI {
    async getAccessToken(_params: { connectionId: string }) {
      return new Ok({ access_token: "test-access-token" });
    }
  }
  return { OAuthAPI: FakeOAuthAPI };
});

/**
 * The agent-facing tool logic (ticket #461, scope (a)): the one-off
 * reminder schedules a queued row (quiet-shifted, dedupe-keyed, launched)
 * and the document request sends immediately; unreachable recipients and
 * bad inputs refuse with guidance the agent can relay.
 */

async function makeReadyWorkspace() {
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
  const { WhatsAppConnectionResource } = await import(
    "@app/lib/resources/whatsapp_connection_resource"
  );
  await WhatsAppConnectionResource.makeNew(adminAuth, {
    wabaId: "waba_tool",
    phoneNumberId: "pnid_tool",
    displayPhoneNumber: null,
    verifiedName: null,
    oauthConnectionId: "con_tool",
    catalogState: [],
  });
  await addWhatsAppPhoneBinding(adminAuth, {
    userId: member.sId,
    phoneNumber: "919876543210",
    consentSource: "admin_attestation",
  });
  return { workspace, adminAuth, member };
}

describe("scheduleWhatsAppReminder", () => {
  beforeEach(() => {
    reminderLaunch.mockClear();
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => Response.json({ messages: [{ id: "wamid_tool" }] }))
    );
  });
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it("schedules a queued row with the quiet-shifted releaseAt and launches the workflow", async () => {
    const { workspace, adminAuth, member } = await makeReadyWorkspace();
    const fireAt = new Date(Date.now() + 6 * 3_600_000);

    const result = await scheduleWhatsAppReminder({
      auth: adminAuth,
      userIdModelId: member.id,
      message: "send the GST certificate to Priya by 5 PM",
      when: fireAt.toISOString(),
      requesterName: "Avanish",
    });
    expect(result.isOk()).toBe(true);
    if (!result.isOk() || !result.value.scheduled) {
      throw new Error("expected a scheduled reminder");
    }
    expect(result.value.dedupeKey).toContain(`reminder-${member.id}-`);

    const row = await WhatsAppNotificationModel.findOne({
      where: { workspaceId: workspace.id, kind: "reminder" },
    });
    expect(row).not.toBeNull();
    const payload = row?.payload as {
      templateName: string;
      bodyParams: string[];
    };
    expect(payload.templateName).toBe("task_reminder");
    expect(payload.bodyParams[0]).toBe("Avanish");
    expect(payload.bodyParams[1]).toContain("GST certificate");

    // The launch targets the row with the row's release instant.
    expect(reminderLaunch).toHaveBeenCalledTimes(1);
    const launchArgs = reminderLaunch.mock.calls[0]?.[0] as {
      notificationModelId: number;
      releaseAt: Date;
    };
    expect(launchArgs.notificationModelId).toBe(row?.id);
    expect(launchArgs.releaseAt.getTime()).toBe(row?.releaseAt.getTime());
  });

  it("refuses a duplicate (same person, time and message) without re-launching", async () => {
    const { adminAuth, member } = await makeReadyWorkspace();
    const when = new Date(Date.now() + 3 * 3_600_000).toISOString();
    const first = await scheduleWhatsAppReminder({
      auth: adminAuth,
      userIdModelId: member.id,
      message: "review the tender draft",
      when,
      requesterName: "Avanish",
    });
    expect(first.isOk() && first.value.scheduled).toBe(true);
    expect(reminderLaunch).toHaveBeenCalledTimes(1);

    const second = await scheduleWhatsAppReminder({
      auth: adminAuth,
      userIdModelId: member.id,
      message: "review the tender draft",
      when,
      requesterName: "Avanish",
    });
    expect(
      second.isOk() && !second.value.scheduled && second.value.skipped
    ).toBeTruthy();
    expect(reminderLaunch).toHaveBeenCalledTimes(1);
  });

  it("refuses invalid and past 'when' values with guidance", async () => {
    const { adminAuth, member } = await makeReadyWorkspace();
    const bad = await scheduleWhatsAppReminder({
      auth: adminAuth,
      userIdModelId: member.id,
      message: "review the tender draft",
      when: "not a date",
      requesterName: "Avanish",
    });
    expect(bad.isErr() && bad.error.code === "invalid_input").toBe(true);

    const past = await scheduleWhatsAppReminder({
      auth: adminAuth,
      userIdModelId: member.id,
      message: "review the tender draft",
      when: "2020-01-01T09:00:00Z",
      requesterName: "Avanish",
    });
    expect(past.isErr() && past.error.code === "invalid_input").toBe(true);
    expect(reminderLaunch).not.toHaveBeenCalled();
  });

  it("refuses an unreachable recipient at schedule time with the targeting guidance", async () => {
    const { workspace, adminAuth, member } = await makeReadyWorkspace();
    // Mute the binding: consent granted but the toggle off.
    const { WhatsAppPhoneBindingModel } = await import(
      "@app/lib/resources/storage/models/whatsapp_phone_binding"
    );
    const binding = await WhatsAppPhoneBindingModel.findOne({
      where: { workspaceId: workspace.id },
    });
    await binding!.update({ whatsappEnabled: false });

    const refused = await scheduleWhatsAppReminder({
      auth: adminAuth,
      userIdModelId: member.id,
      message: "review the tender draft",
      when: new Date(Date.now() + 3_600_000).toISOString(),
      requesterName: "Avanish",
    });
    expect(
      refused.isErr() && refused.error.code === "unreachable_recipient"
    ).toBe(true);
    if (refused.isErr()) {
      expect(refused.error.message).toContain("muted");
    }
    expect(
      await WhatsAppNotificationModel.count({
        where: { workspaceId: workspace.id, kind: "reminder" },
      })
    ).toBe(0);
    expect(reminderLaunch).not.toHaveBeenCalled();
  });
});

describe("sendWhatsAppDocumentRequest", () => {
  beforeEach(() => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => Response.json({ messages: [{ id: "wamid_doc" }] }))
    );
  });
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it("sends the document_request template immediately and records the ledger row", async () => {
    const { workspace, adminAuth, member } = await makeReadyWorkspace();
    const fetchMock = vi.fn(async () =>
      Response.json({ messages: [{ id: "wamid_doc_1" }] })
    );
    vi.stubGlobal("fetch", fetchMock);

    const result = await sendWhatsAppDocumentRequest({
      auth: adminAuth,
      userIdModelId: member.id,
      document: "the GST certificate",
      context: "tender IREPS/2026/041",
      deadline: new Date(Date.now() + 86_400_000).toISOString(),
    });
    expect(result.isOk()).toBe(true);
    if (result.isOk()) {
      expect(result.value.outcome).toBe("sent");
    }

    const ledger = await WhatsAppSendLedgerModel.findAll({
      where: { workspaceId: workspace.id, kind: "agent_tool_document_request" },
    });
    expect(ledger).toHaveLength(1);
    expect(ledger[0]?.templateName).toBe("document_request");

    const call = fetchMock.mock.calls[0] as unknown as [
      string,
      { body: string },
    ];
    const payload = JSON.parse(call[1].body) as {
      template: {
        name: string;
        components: { parameters: { text: string }[] }[];
      };
    };
    expect(payload.template.name).toBe("document_request");
    const texts = payload.template.components[0]?.parameters.map((p) => p.text);
    expect(texts?.[0]).toBe("the GST certificate");
    expect(texts?.[1]).toBe("tender IREPS/2026/041");
    // The deadline renders as an IST string.
    expect(texts?.[2]).toContain("IST");
  });

  it("refuses an invalid deadline without any HTTP call", async () => {
    const { adminAuth, member } = await makeReadyWorkspace();
    const fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);

    const result = await sendWhatsAppDocumentRequest({
      auth: adminAuth,
      userIdModelId: member.id,
      document: "the GST certificate",
      context: "tender IREPS/2026/041",
      deadline: "soon",
    });
    expect(result.isErr() && result.error.code === "invalid_input").toBe(true);
    expect(fetchMock).not.toHaveBeenCalled();
  });
});

describe("whatsappTargetingGuidance (the agent-facing refusals)", () => {
  it("names the cap and the Meta billing pointer for cap exhaustion", () => {
    const guidance = whatsappTargetingGuidance("cap_exhausted");
    expect(guidance).toContain("monthly WhatsApp send cap");
    expect(guidance).toMatch(/Meta/);
    expect(guidance).toContain("Billing");
  });

  it("names STOP as the global opt-out", () => {
    expect(whatsappTargetingGuidance("stop_listed")).toMatch(/STOP/);
  });
});
