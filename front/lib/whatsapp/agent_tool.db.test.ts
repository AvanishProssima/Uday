import { Authenticator } from "@app/lib/auth";
import { MembershipResource } from "@app/lib/resources/membership_resource";
import { WhatsAppConnectionResource } from "@app/lib/resources/whatsapp_connection_resource";
import { WhatsAppNotificationResource } from "@app/lib/resources/whatsapp_notification_resource";
import { WhatsAppPhoneBindingResource } from "@app/lib/resources/whatsapp_phone_binding_resource";
import { WhatsAppSendLedgerResource } from "@app/lib/resources/whatsapp_send_ledger_resource";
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
import {
  sentTemplateParams,
  stubWhatsAppGraphFetch,
} from "@app/tests/utils/whatsapp_test_utils";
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
 * bad inputs refuse with guidance the agent can relay. A time that carries
 * no zone is read in Asia/Kolkata — the workspace timezone.
 */

const BINDING_PHONE = "919876543210";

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
    phoneNumber: BINDING_PHONE,
    consentSource: "admin_attestation",
  });
  return { workspace, adminAuth, member };
}

/** The workspace's queued rows of one kind. */
async function queuedRows(
  workspaceId: number,
  kind: "reminder"
): Promise<WhatsAppNotificationResource[]> {
  const rows =
    await WhatsAppNotificationResource.listForWorkspaceModelId(workspaceId);
  return rows.filter((row) => row.kind === kind);
}

describe("scheduleWhatsAppReminder", () => {
  beforeEach(() => {
    reminderLaunch.mockClear();
    stubWhatsAppGraphFetch();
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

    const rows = await queuedRows(workspace.id, "reminder");
    expect(rows).toHaveLength(1);
    const row = rows[0];
    if (row === undefined) {
      throw new Error("expected the queued reminder row");
    }
    expect(row.payloadString("templateName")).toBe("task_reminder");
    const bodyParams = row.payloadRecord.bodyParams;
    expect(bodyParams).toEqual([
      "Avanish",
      "send the GST certificate to Priya by 5 PM",
    ]);

    // The launch targets the row with the row's release instant.
    expect(reminderLaunch).toHaveBeenCalledTimes(1);
    const launchArgs = reminderLaunch.mock.calls[0]?.[0];
    expect(launchArgs).toEqual({
      notificationModelId: row.id,
      releaseAt: row.releaseAt,
    });
  });

  it("refuses a duplicate (same person, time and message) without re-launching", async () => {
    const { adminAuth, member } = await makeReadyWorkspace();
    const when = new Date(Date.now() + 3 * 3_600_000).toISOString();
    const reminder = {
      auth: adminAuth,
      userIdModelId: member.id,
      message: "review the tender draft",
      when,
      requesterName: "Avanish",
    };
    const first = await scheduleWhatsAppReminder(reminder);
    expect(first.isOk() && first.value.scheduled).toBe(true);
    expect(reminderLaunch).toHaveBeenCalledTimes(1);

    const second = await scheduleWhatsAppReminder(reminder);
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

  it("reads a date-only `when` as that morning in Asia/Kolkata (never the next day)", async () => {
    const { adminAuth, member } = await makeReadyWorkspace();

    const result = await scheduleWhatsAppReminder({
      auth: adminAuth,
      userIdModelId: member.id,
      message: "review the tender draft",
      when: "2030-01-15",
      requesterName: "Avanish",
    });
    expect(result.isOk() && result.value.scheduled).toBe(true);
    if (!result.isOk() || !result.value.scheduled) {
      throw new Error("expected a scheduled reminder");
    }
    // 15 Jan 2030 00:00 IST...
    expect(result.value.fireAtISO).toBe("2030-01-14T18:30:00.000Z");
    // ...held to the quiet-hours end: 08:00 IST == 02:30 UTC, the SAME day.
    expect(result.value.releaseAtISO).toBe("2030-01-15T02:30:00.000Z");
    expect(result.value.quietHoursShifted).toBe(true);
  });

  it("reads a bare datetime as Asia/Kolkata wall-clock time", async () => {
    const { adminAuth, member } = await makeReadyWorkspace();

    const result = await scheduleWhatsAppReminder({
      auth: adminAuth,
      userIdModelId: member.id,
      message: "review the tender draft",
      // "5 PM" for the workspace is 17:00 IST == 11:30 UTC — not 17:00 UTC.
      when: "2030-01-15T17:00:00",
      requesterName: "Avanish",
    });
    expect(result.isOk() && result.value.scheduled).toBe(true);
    if (!result.isOk() || !result.value.scheduled) {
      throw new Error("expected a scheduled reminder");
    }
    expect(result.value.fireAtISO).toBe("2030-01-15T11:30:00.000Z");
    expect(result.value.quietHoursShifted).toBe(false);
  });

  it("honours an explicit UTC offset on `when`", async () => {
    const { adminAuth, member } = await makeReadyWorkspace();

    const result = await scheduleWhatsAppReminder({
      auth: adminAuth,
      userIdModelId: member.id,
      message: "review the tender draft",
      when: "2030-01-15T12:30:00Z",
      requesterName: "Avanish",
    });
    expect(result.isOk() && result.value.scheduled).toBe(true);
    if (!result.isOk() || !result.value.scheduled) {
      throw new Error("expected a scheduled reminder");
    }
    expect(result.value.fireAtISO).toBe("2030-01-15T12:30:00.000Z");
  });

  it("refuses an unreachable recipient at schedule time with the targeting guidance", async () => {
    const { adminAuth, member, workspace } = await makeReadyWorkspace();
    // Mute the binding: consent granted but the toggle off.
    const binding =
      await WhatsAppPhoneBindingResource.fetchByUserAndWorkspaceModelIds(
        workspace.id,
        member.id
      );
    expect(binding).not.toBeNull();
    if (binding === null) {
      throw new Error("expected the member's Phone Binding");
    }
    await binding.setConsentState({
      state: "granted",
      source: "admin_attestation",
      whatsappEnabled: false,
    });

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
    expect(await queuedRows(workspace.id, "reminder")).toHaveLength(0);
    expect(reminderLaunch).not.toHaveBeenCalled();
  });

  it("refuses a teammate removed from the workspace, saying why", async () => {
    const { adminAuth, member, workspace } = await makeReadyWorkspace();
    await MembershipResource.revokeMembership({ user: member, workspace });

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
      expect(refused.error.message).toMatch(/no longer a member/);
    }
    expect(await queuedRows(workspace.id, "reminder")).toHaveLength(0);
    expect(reminderLaunch).not.toHaveBeenCalled();
  });
});

describe("sendWhatsAppDocumentRequest", () => {
  beforeEach(() => {
    stubWhatsAppGraphFetch({ messages: [{ id: "wamid_doc" }] });
  });
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it("sends the document_request template immediately and records the ledger row", async () => {
    const { adminAuth, member, workspace } = await makeReadyWorkspace();
    const { requests } = stubWhatsAppGraphFetch({
      messages: [{ id: "wamid_doc_1" }],
    });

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

    const ledger = await WhatsAppSendLedgerResource.listForWorkspaceModelId(
      workspace.id
    );
    expect(ledger).toHaveLength(1);
    expect(ledger[0]?.kind).toBe("agent_tool_document_request");
    expect(ledger[0]?.templateName).toBe("document_request");

    const texts = sentTemplateParams(requests);
    expect(texts[0]).toBe("the GST certificate");
    expect(texts[1]).toBe("tender IREPS/2026/041");
    // The deadline renders as an IST string.
    expect(texts[2]).toContain("IST");
  });

  it("refuses an invalid deadline without any HTTP call", async () => {
    const { adminAuth, member } = await makeReadyWorkspace();
    const { fetchMock } = stubWhatsAppGraphFetch();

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

  it("renders a date-only deadline as that Asia/Kolkata date", async () => {
    const { adminAuth, member } = await makeReadyWorkspace();
    const { requests } = stubWhatsAppGraphFetch({
      messages: [{ id: "wamid_doc_date" }],
    });

    const result = await sendWhatsAppDocumentRequest({
      auth: adminAuth,
      userIdModelId: member.id,
      document: "the GST certificate",
      context: "tender IREPS/2026/041",
      deadline: "2030-01-15",
    });
    expect(result.isOk()).toBe(true);

    // The date the agent asked for — not "15 Jan, 5:29 am" rolled to the 16th.
    expect(sentTemplateParams(requests)[2]).toBe("Tue, 15 Jan");
  });
});

describe("whatsappTargetingGuidance (the agent-facing refusals)", () => {
  it("names the cap and the Meta billing pointer for cap exhaustion", () => {
    const guidance = whatsappTargetingGuidance("cap_exhausted");
    expect(guidance).toContain("monthly WhatsApp send cap");
    expect(guidance).toMatch(/Meta/);
    expect(guidance).toContain("Billing");
  });

  it("does not call the cap an admin action — it is a platform setting", () => {
    expect(whatsappTargetingGuidance("cap_exhausted")).not.toMatch(/admin/i);
  });

  it("names STOP as the global opt-out", () => {
    expect(whatsappTargetingGuidance("stop_listed")).toMatch(/STOP/);
  });

  it("names a revoked membership", () => {
    expect(whatsappTargetingGuidance("no_membership")).toMatch(
      /no longer a member/
    );
  });
});
