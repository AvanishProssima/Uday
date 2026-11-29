import { Authenticator } from "@app/lib/auth";
import { WhatsAppConnectionResource } from "@app/lib/resources/whatsapp_connection_resource";
import { WhatsAppSendLedgerResource } from "@app/lib/resources/whatsapp_send_ledger_resource";
import { applyWhatsAppNormalizedEvent } from "@app/lib/whatsapp/event_processor";
import {
  addWhatsAppPhoneBinding,
  listWhatsAppPhoneBindings,
} from "@app/lib/whatsapp/phone_bindings";
import { GroupFactory } from "@app/tests/utils/GroupFactory";
import { MembershipFactory } from "@app/tests/utils/MembershipFactory";
import { UserFactory } from "@app/tests/utils/UserFactory";
import { WorkspaceFactory } from "@app/tests/utils/WorkspaceFactory";
import type {
  WhatsAppInboundMessageEventType,
  WhatsAppInboundStatusEventType,
} from "@app/types/whatsapp";
import { describe, expect, it, vi } from "vitest";

/**
 * Delivery verification + STOP consumption (ticket #460): the event
 * processor consumes WA-2's normalized events. ACCEPTED IS NOT DELIVERED
 * (probe finding F1) — the DELIVERED status makes the binding a Verified
 * Number; a failed delivery (131026 / 131047) flags it with actionable
 * messaging; an inbound standalone "stop" (any case) revokes consent
 * through the F5 seam. DB-backed: the state under test is the stored one.
 */

const CONNECTED_PHONE_NUMBER_ID = "109876543210987";

async function makeConnectedWorkspace(): Promise<{
  adminAuth: Authenticator;
  memberSId: string;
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

  const created = await WhatsAppConnectionResource.makeNew(adminAuth, {
    wabaId: "waba_test",
    phoneNumberId: CONNECTED_PHONE_NUMBER_ID,
    displayPhoneNumber: "+1 555-168-4515",
    verifiedName: "Prossima Test",
    oauthConnectionId: "con_test",
    catalogState: [],
  });
  expect(created.isOk()).toBe(true);

  return { adminAuth, memberSId: member.sId };
}

function statusEvent(
  overrides: Partial<WhatsAppInboundStatusEventType> = {}
): WhatsAppInboundStatusEventType {
  return {
    kind: "status",
    eventId: "wamid_out_1:delivered:1749416400",
    phoneNumberId: CONNECTED_PHONE_NUMBER_ID,
    wamid: "wamid_out_1",
    waId: "919876543210",
    status: "delivered",
    timestamp: "1749416400",
    ...overrides,
  };
}

function messageEvent(
  overrides: Partial<WhatsAppInboundMessageEventType> = {}
): WhatsAppInboundMessageEventType {
  return {
    kind: "message",
    eventId: "wamid_in_1",
    phoneNumberId: CONNECTED_PHONE_NUMBER_ID,
    wamid: "wamid_in_1",
    waId: "919876543210",
    type: "text",
    timestamp: "1749416500",
    text: "stop",
    ...overrides,
  };
}

describe("Verified Number rides delivery", () => {
  it("a DELIVERED status event verifies the binding (first delivered outbound)", async () => {
    const { adminAuth, memberSId } = await makeConnectedWorkspace();
    await addWhatsAppPhoneBinding(adminAuth, {
      userId: memberSId,
      phoneNumber: "919876543210",
      consentSource: null,
    });

    const outcome = await applyWhatsAppNormalizedEvent({
      event: statusEvent(),
    });

    expect(outcome.outcome).toBe("applied");
    const bindings = await listWhatsAppPhoneBindings(adminAuth);
    expect(bindings[0].verifiedAt).not.toBeNull();
    expect(bindings[0].lastDeliveryError).toBeNull();
  });

  it("verification is idempotent — the first delivered timestamp wins", async () => {
    const { adminAuth, memberSId } = await makeConnectedWorkspace();
    await addWhatsAppPhoneBinding(adminAuth, {
      userId: memberSId,
      phoneNumber: "919876543210",
      consentSource: null,
    });
    await applyWhatsAppNormalizedEvent({
      event: statusEvent(),
    });
    const first = (await listWhatsAppPhoneBindings(adminAuth))[0].verifiedAt;

    await applyWhatsAppNormalizedEvent({
      event: statusEvent({
        eventId: "wamid_out_2:delivered:1749416500",
        wamid: "wamid_out_2",
      }),
    });

    expect((await listWhatsAppPhoneBindings(adminAuth))[0].verifiedAt).toBe(
      first
    );
  });

  it("records the recipient BSUID when the event ships it (probe amendment 5)", async () => {
    const { adminAuth, memberSId } = await makeConnectedWorkspace();
    await addWhatsAppPhoneBinding(adminAuth, {
      userId: memberSId,
      phoneNumber: "919876543210",
      consentSource: null,
    });

    await applyWhatsAppNormalizedEvent({
      event: statusEvent({ recipientUserId: "IN.4285923475070628" }),
    });

    expect((await listWhatsAppPhoneBindings(adminAuth))[0].waBsuid).toBe(
      "IN.4285923475070628"
    );
  });

  it("sent and read statuses change nothing", async () => {
    const { adminAuth, memberSId } = await makeConnectedWorkspace();
    await addWhatsAppPhoneBinding(adminAuth, {
      userId: memberSId,
      phoneNumber: "919876543210",
      consentSource: null,
    });

    await applyWhatsAppNormalizedEvent({
      event: statusEvent({ status: "sent", eventId: "w:sent:t" }),
    });
    await applyWhatsAppNormalizedEvent({
      event: statusEvent({ status: "read", eventId: "w:read:t" }),
    });

    const binding = (await listWhatsAppPhoneBindings(adminAuth))[0];
    expect(binding.verifiedAt).toBeNull();
    expect(binding.lastDeliveryError).toBeNull();
  });

  it("a later DELIVERED clears a failure flag (delivery truth supersedes)", async () => {
    const { adminAuth, memberSId } = await makeConnectedWorkspace();
    await addWhatsAppPhoneBinding(adminAuth, {
      userId: memberSId,
      phoneNumber: "919876543210",
      consentSource: null,
    });

    await applyWhatsAppNormalizedEvent({
      event: statusEvent({
        status: "failed",
        eventId: "w:failed:t",
        errorCode: 131026,
        errorTitle: "Recipient phone number is not on WhatsApp",
      }),
    });
    expect(
      (await listWhatsAppPhoneBindings(adminAuth))[0].lastDeliveryError
    ).not.toBeNull();

    await applyWhatsAppNormalizedEvent({
      event: statusEvent({ eventId: "w:delivered:t" }),
    });

    const binding = (await listWhatsAppPhoneBindings(adminAuth))[0];
    expect(binding.verifiedAt).not.toBeNull();
    expect(binding.lastDeliveryError).toBeNull();
  });

  it("a DELIVERED replay after a post-verification failure still clears the flag", async () => {
    const { adminAuth, memberSId } = await makeConnectedWorkspace();
    await addWhatsAppPhoneBinding(adminAuth, {
      userId: memberSId,
      phoneNumber: "919876543210",
      consentSource: null,
    });

    await applyWhatsAppNormalizedEvent({ event: statusEvent() }); // verified
    await applyWhatsAppNormalizedEvent({
      event: statusEvent({
        status: "failed",
        eventId: "w:failed2:t",
        errorCode: 131047,
        errorTitle: "Re-engagement message",
      }),
    });
    expect(
      (await listWhatsAppPhoneBindings(adminAuth))[0].lastDeliveryError
    ).not.toBeNull();

    // The delivered replay (idempotent on verifiedAt) must still clear the
    // newer failure flag — a delivered status is the newest truth.
    await applyWhatsAppNormalizedEvent({
      event: statusEvent({ eventId: "w:delivered2:t" }),
    });

    const binding = (await listWhatsAppPhoneBindings(adminAuth))[0];
    expect(binding.lastDeliveryError).toBeNull();
    expect(binding.verifiedAt).not.toBeNull();
  });
});

describe("failed delivery flags the binding (actionable, in-product)", () => {
  it("131026 flags the number as not on WhatsApp", async () => {
    const { adminAuth, memberSId } = await makeConnectedWorkspace();
    await addWhatsAppPhoneBinding(adminAuth, {
      userId: memberSId,
      phoneNumber: "919876543210",
      consentSource: null,
    });

    const outcome = await applyWhatsAppNormalizedEvent({
      event: statusEvent({
        status: "failed",
        eventId: "w:failed:t",
        errorCode: 131026,
        errorTitle: "Recipient phone number is not on WhatsApp",
      }),
    });

    expect(outcome.outcome).toBe("applied");
    const binding = (await listWhatsAppPhoneBindings(adminAuth))[0];
    expect(binding.verifiedAt).toBeNull();
    expect(binding.lastDeliveryError?.code).toBe(131026);
    expect(binding.lastDeliveryError?.message).toMatch(/not on WhatsApp/i);
  });

  it("131047 flags the async window-expiry failure (probe finding F1)", async () => {
    const { adminAuth, memberSId } = await makeConnectedWorkspace();
    await addWhatsAppPhoneBinding(adminAuth, {
      userId: memberSId,
      phoneNumber: "919876543210",
      consentSource: null,
    });

    await applyWhatsAppNormalizedEvent({
      event: statusEvent({
        status: "failed",
        eventId: "w:failed131047:t",
        errorCode: 131047,
        errorTitle: "Re-engagement message",
      }),
    });

    const binding = (await listWhatsAppPhoneBindings(adminAuth))[0];
    expect(binding.lastDeliveryError?.code).toBe(131047);
    expect(binding.lastDeliveryError?.message).toMatch(/24-hour window/i);
    expect(binding.verifiedAt).toBeNull();
  });

  it("a failed status without a known code still flags generically", async () => {
    const { adminAuth, memberSId } = await makeConnectedWorkspace();
    await addWhatsAppPhoneBinding(adminAuth, {
      userId: memberSId,
      phoneNumber: "919876543210",
      consentSource: null,
    });

    await applyWhatsAppNormalizedEvent({
      event: statusEvent({
        status: "failed",
        eventId: "w:failedx:t",
        errorTitle: "Something else broke",
      }),
    });

    const binding = (await listWhatsAppPhoneBindings(adminAuth))[0];
    expect(binding.lastDeliveryError?.code).toBeNull();
    expect(binding.lastDeliveryError?.message).toMatch(/Something else broke/);
  });
});

describe("inbound STOP message", () => {
  it("a standalone 'stop' (any case) revokes consent through the text path", async () => {
    const { adminAuth, memberSId } = await makeConnectedWorkspace();
    await addWhatsAppPhoneBinding(adminAuth, {
      userId: memberSId,
      phoneNumber: "+919876543210",
      consentSource: "admin_attestation",
    });

    const outcome = await applyWhatsAppNormalizedEvent({
      event: messageEvent({ text: "Stop" }), // capitalized — the probe's case
    });

    expect(outcome.outcome).toBe("applied");
    const binding = (await listWhatsAppPhoneBindings(adminAuth))[0];
    expect(binding.consentState).toBe("revoked");
    expect(binding.stoppedAt).not.toBeNull();
    expect(binding.whatsappEnabled).toBe(false);
  });

  it("a non-STOP message never touches consent — it is two-way chat's, not the consent boundary's", async () => {
    const { adminAuth, memberSId } = await makeConnectedWorkspace();
    await addWhatsAppPhoneBinding(adminAuth, {
      userId: memberSId,
      phoneNumber: "919876543210",
      consentSource: "admin_attestation",
    });
    const launchChatTurn = vi.fn(async () => true);

    const outcome = await applyWhatsAppNormalizedEvent({
      event: messageEvent({
        eventId: "wamid_in_2",
        wamid: "wamid_in_2",
        text: "stop chasing me about the GST certificate",
      }),
      dependencies: { launchChatTurn },
    });

    // Routed to chat (ticket #462), which refuses it silently here: this
    // workspace has not enabled the WhatsApp integration. Nothing was sent
    // and no chat turn was started.
    expect(outcome).toEqual({ outcome: "silent", reason: "feature_disabled" });
    expect(launchChatTurn).not.toHaveBeenCalled();
    const binding = (await listWhatsAppPhoneBindings(adminAuth))[0];
    expect(binding.consentState).toBe("granted");
    expect(binding.stoppedAt).toBeNull();
  });

  it("records the sender BSUID on the STOP (probe amendment 5)", async () => {
    const { adminAuth, memberSId } = await makeConnectedWorkspace();
    await addWhatsAppPhoneBinding(adminAuth, {
      userId: memberSId,
      phoneNumber: "919876543210",
      consentSource: "admin_attestation",
    });

    await applyWhatsAppNormalizedEvent({
      event: messageEvent({ fromUserId: "US.13491208655302741918" }),
    });

    expect((await listWhatsAppPhoneBindings(adminAuth))[0].waBsuid).toBe(
      "US.13491208655302741918"
    );
  });
});

describe("events that cannot bind to state are ignored honestly", () => {
  it("an unknown waId is ignored (no reply, no crash)", async () => {
    await makeConnectedWorkspace();

    const outcome = await applyWhatsAppNormalizedEvent({
      event: messageEvent({ waId: "910000000000" }),
    });

    expect(outcome.outcome).toBe("no_binding");
  });

  it("an unhandled event shape reports unhandled, not applied", async () => {
    await makeConnectedWorkspace();
    const launchChatTurn = vi.fn(async () => true);

    // A text message that carries no text: nothing to act on at all.
    const outcome = await applyWhatsAppNormalizedEvent({
      event: messageEvent({ type: "text", text: undefined }),
      dependencies: { launchChatTurn },
    });

    expect(outcome).toEqual({
      outcome: "unhandled",
      detail: "message:text:no-content",
    });
    expect(launchChatTurn).not.toHaveBeenCalled();
  });

  it("a reaction is never routed and never answered — it carries no request (operator decision, 2026-11-25)", async () => {
    await makeConnectedWorkspace();
    const launchChatTurn = vi.fn(async () => true);

    const outcome = await applyWhatsAppNormalizedEvent({
      event: messageEvent({ type: "reaction", text: undefined }),
      dependencies: { launchChatTurn },
    });

    expect(outcome).toEqual({
      outcome: "unhandled",
      detail: "message:reaction:no-content",
    });
    expect(launchChatTurn).not.toHaveBeenCalled();
  });

  it("a photo whose event carries no media reference is NOT dropped as unhandled — an unknown sender stays silent", async () => {
    await makeConnectedWorkspace();
    const launchChatTurn = vi.fn(async () => true);

    // Actionable (a bound teammate would be told their attachment could not
    // be opened), so it is routed; this sender is not bound, and unknown
    // numbers are never answered (decision #427).
    const outcome = await applyWhatsAppNormalizedEvent({
      event: messageEvent({ type: "image", text: undefined }),
      dependencies: { launchChatTurn },
    });

    expect(outcome).toEqual({ outcome: "silent", reason: "no_binding" });
    expect(launchChatTurn).not.toHaveBeenCalled();
  });

  it("a message type two-way chat cannot read is routed, so the teammate is told — never left in silence", async () => {
    await makeConnectedWorkspace();
    const launchChatTurn = vi.fn(async () => true);

    const outcome = await applyWhatsAppNormalizedEvent({
      event: messageEvent({
        eventId: "wamid_in_sticker",
        wamid: "wamid_in_sticker",
        type: "sticker",
        text: undefined,
      }),
      dependencies: { launchChatTurn },
    });

    // The sender's number is not bound in this workspace: unknown senders
    // are never answered (decision #427).
    expect(outcome).toEqual({ outcome: "silent", reason: "no_binding" });
    expect(launchChatTurn).not.toHaveBeenCalled();
  });
});

// ─── WA-5: send-ledger correlation (ticket #461, probe amendment 6) ──────────

describe("send-ledger correlation (status receipts -> ledger rows)", () => {
  it("consumes a delivered receipt's status + pricing onto the ledger row", async () => {
    const { adminAuth, memberSId } = await makeConnectedWorkspace();
    await addWhatsAppPhoneBinding(adminAuth, {
      userId: memberSId,
      phoneNumber: "919876543210",
      consentSource: "admin_attestation",
    });
    await WhatsAppSendLedgerResource.makeNew(adminAuth, {
      wamid: "wamid_ledger_1",
      kind: "task_assignment",
      templateName: "task_assigned",
      language: "en",
      recipientPhone: "919876543210",
    });

    const outcome = await applyWhatsAppNormalizedEvent({
      event: statusEvent({
        eventId: "evt-ledger-1",
        wamid: "wamid_ledger_1",
        status: "delivered",
        pricing: { billable: true, pricingModel: "CBP", category: "utility" },
      }),
    });
    // The binding half still applies (the Verified Number transition).
    expect(outcome.outcome).toBe("applied");

    const row = await WhatsAppSendLedgerResource.fetchByWamid("wamid_ledger_1");
    expect(row?.status).toBe("delivered");
    expect(row?.pricingBillable).toBe(true);
    expect(row?.pricingModel).toBe("CBP");
    expect(row?.pricingCategory).toBe("utility");
  });

  it("records the failure code from a failed receipt", async () => {
    const { adminAuth, memberSId } = await makeConnectedWorkspace();
    await addWhatsAppPhoneBinding(adminAuth, {
      userId: memberSId,
      phoneNumber: "919876543210",
      consentSource: "admin_attestation",
    });
    await WhatsAppSendLedgerResource.makeNew(adminAuth, {
      wamid: "wamid_ledger_2",
      kind: "due_digest",
      recipientPhone: "919876543210",
    });

    await applyWhatsAppNormalizedEvent({
      event: statusEvent({
        eventId: "evt-ledger-2",
        wamid: "wamid_ledger_2",
        status: "failed",
        errorCode: 131_047,
        errorTitle: "Re-engagement message",
      }),
    });

    const row = await WhatsAppSendLedgerResource.fetchByWamid("wamid_ledger_2");
    expect(row?.status).toBe("failed");
    expect(row?.statusErrorCode).toBe(131_047);
  });

  it("consumes sent/read receipts (no binding change, ledger still updated)", async () => {
    const { adminAuth } = await makeConnectedWorkspace();
    await WhatsAppSendLedgerResource.makeNew(adminAuth, {
      wamid: "wamid_ledger_3",
      kind: "due_sweep_24h",
      recipientPhone: "919876543210",
    });

    const outcome = await applyWhatsAppNormalizedEvent({
      event: statusEvent({
        eventId: "evt-ledger-3",
        wamid: "wamid_ledger_3",
        status: "sent",
      }),
    });
    expect(outcome.outcome).toBe("unhandled");

    const row = await WhatsAppSendLedgerResource.fetchByWamid("wamid_ledger_3");
    expect(row?.status).toBe("sent");
  });

  it("tolerates receipts for unknown wamids (no ledger row, no crash)", async () => {
    const outcome = await applyWhatsAppNormalizedEvent({
      event: statusEvent({
        eventId: "evt-ledger-4",
        wamid: "wamid_unknown",
        status: "delivered",
      }),
    });
    // The correlation is a no-op on an unknown wamid; the event then flows
    // through the normal (here: unresolvable) application path.
    expect(outcome.outcome).toBe("no_connection");
  });
});
