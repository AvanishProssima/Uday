import {
  createConversation,
  deleteOrLeaveConversation,
} from "@app/lib/api/assistant/conversation";
import { Authenticator } from "@app/lib/auth";
import { ConversationResource } from "@app/lib/resources/conversation_resource";
import { FeatureFlagResource } from "@app/lib/resources/feature_flag_resource";
import { MembershipResource } from "@app/lib/resources/membership_resource";
import { WhatsAppChatThreadResource } from "@app/lib/resources/whatsapp_chat_thread_resource";
import { WhatsAppConnectionResource } from "@app/lib/resources/whatsapp_connection_resource";
import { WhatsAppPhoneBindingResource } from "@app/lib/resources/whatsapp_phone_binding_resource";
import { WHATSAPP_CONVERSATION_IDLE_MS } from "@app/lib/whatsapp/chat_window";
import { setWhatsAppAgentDesignation } from "@app/lib/whatsapp/connection_service";
import { applyWhatsAppNormalizedEvent } from "@app/lib/whatsapp/event_processor";
import type {
  WhatsAppChatTurnArgs,
  WhatsAppChatTurnLauncher,
} from "@app/lib/whatsapp/inbound_router";
import {
  addWhatsAppPhoneBinding,
  applyWhatsAppStop,
} from "@app/lib/whatsapp/phone_bindings";
import { AgentConfigurationFactory } from "@app/tests/utils/AgentConfigurationFactory";
import { GroupFactory } from "@app/tests/utils/GroupFactory";
import { MembershipFactory } from "@app/tests/utils/MembershipFactory";
import { UserFactory } from "@app/tests/utils/UserFactory";
import { WorkspaceFactory } from "@app/tests/utils/WorkspaceFactory";
import { GLOBAL_AGENTS_SID } from "@app/types/assistant/assistant";
import type { WorkspaceType } from "@app/types/user";
import type { WhatsAppInboundMessageEventType } from "@app/types/whatsapp";
import { describe, expect, it, vi } from "vitest";

/**
 * Inbound routing (ticket #462), through the processor seam: who gets an
 * answer, which conversation a message lands in, and what is handed to the
 * chat turn. The turn launcher is the one injected edge (Temporal); the
 * clock is fixed, and the window anchor comes from Meta's message time.
 * DB-backed: the thread and conversation under test are the stored ones.
 */

const CONNECTED_PHONE_NUMBER_ID = "109876543210987";
const SENDER_PHONE = "919876543210";
const SECOND_MS = 1_000;
const MINUTE_MS = 60 * SECOND_MS;
const HOUR_MS = 60 * MINUTE_MS;
// Mon, 23 Nov 2026, 10:00:00 UTC — Meta's timestamp for the first inbound.
const T0_MS = Date.UTC(2026, 10, 23, 10, 0, 0);
// The ingest moment. Irrelevant to the window anchor, which is Meta's time.
const NOW = new Date(T0_MS + 5 * MINUTE_MS);

type TestUser = Awaited<ReturnType<typeof UserFactory.basic>>;
type TurnLauncherMock = ReturnType<typeof launcher>;

interface ChatWorkspace {
  workspace: WorkspaceType;
  adminAuth: Authenticator;
  /** The TEAMMATE's Authenticator — the identity an inbound is handled as. */
  memberAuth: Authenticator;
  member: TestUser;
}

function messageEvent(
  overrides: Partial<WhatsAppInboundMessageEventType> = {}
): WhatsAppInboundMessageEventType {
  return {
    kind: "message",
    eventId: "wamid.in_1",
    phoneNumberId: CONNECTED_PHONE_NUMBER_ID,
    wamid: "wamid.in_1",
    waId: SENDER_PHONE,
    type: "text",
    timestamp: epochSeconds(T0_MS),
    text: "where does the GST certificate stand?",
    ...overrides,
  };
}

function epochSeconds(atMs: number): string {
  return String(atMs / 1_000);
}

describe("inbound routing — who gets an answer", () => {
  it("is silent for an unknown number: no binding, no thread, no turn", async () => {
    const chat = await makeChatWorkspace();
    const launch = launcher();

    const outcome = await applyWhatsAppNormalizedEvent({
      event: messageEvent({ waId: "910000000000" }),
      dependencies: { now: () => NOW, launchChatTurn: launch },
    });

    expect(outcome).toEqual({ outcome: "silent", reason: "no_binding" });
    expect(launch).not.toHaveBeenCalled();
    await expect(senderBinding(chat)).resolves.toBeNull();
  });

  it("starts a turn for a bound, consented teammate — in a new conversation, with the default agent", async () => {
    const chat = await makeChatWorkspace({ bindSender: true });
    const launch = launcher();

    const outcome = await applyWhatsAppNormalizedEvent({
      event: messageEvent(),
      dependencies: { now: () => NOW, launchChatTurn: launch },
    });

    expect(outcome).toEqual({ outcome: "enqueued" });
    expect(launch).toHaveBeenCalledTimes(1);
    const args: WhatsAppChatTurnArgs | undefined = launch.mock.calls[0]?.[0];
    expect(args).toEqual({
      workspaceId: chat.workspace.sId,
      userId: chat.member.sId,
      threadModelId: expect.any(Number),
      agentConfigurationId: GLOBAL_AGENTS_SID.UDAY,
      inbound: {
        wamid: "wamid.in_1",
        waId: SENDER_PHONE,
        waBsuid: null,
        // Meta's message time, not the ingest time.
        inboundAtISO: new Date(T0_MS).toISOString(),
        kind: "text",
        text: "where does the GST certificate stand?",
        media: null,
        mediaKind: null,
        unsupportedType: null,
      },
    });

    const thread = await senderThread(chat);
    expect(thread.agentConfigurationId).toBe(GLOBAL_AGENTS_SID.UDAY);
    expect(thread.lastInboundAt.getTime()).toBe(T0_MS);
    expect(thread.lastInboundWamid).toBe("wamid.in_1");
    // The conversation exists, in the sender's workspace.
    await expect(
      ConversationResource.fetchByModelIds(chat.memberAuth, [
        thread.conversationId,
      ])
    ).resolves.toHaveLength(1);
  });

  it("is silent for a STOP-ed sender (the targeting rule) and starts no turn", async () => {
    const chat = await makeChatWorkspace({ bindSender: true });
    await applyWhatsAppStop({
      workspace: { sId: chat.workspace.sId, id: chat.workspace.id },
      waId: SENDER_PHONE,
      source: "stop_inbound",
    });
    const launch = launcher();

    const outcome = await applyWhatsAppNormalizedEvent({
      event: messageEvent(),
      dependencies: { now: () => NOW, launchChatTurn: launch },
    });

    expect(outcome).toEqual({ outcome: "silent", reason: "stop_listed" });
    expect(launch).not.toHaveBeenCalled();
  });

  it("is silent for a teammate whose consent is still pending", async () => {
    await makeChatWorkspace({ bindSender: true, consentSource: null });
    const launch = launcher();

    const outcome = await applyWhatsAppNormalizedEvent({
      event: messageEvent(),
      dependencies: { now: () => NOW, launchChatTurn: launch },
    });

    expect(outcome).toEqual({ outcome: "silent", reason: "consent_pending" });
    expect(launch).not.toHaveBeenCalled();
  });

  it("is silent for a teammate removed from the workspace", async () => {
    const chat = await makeChatWorkspace({ bindSender: true });
    // The membership ends; the binding stays.
    await MembershipResource.revokeMembership({
      user: chat.member,
      workspace: chat.workspace,
    });
    const launch = launcher();

    const outcome = await applyWhatsAppNormalizedEvent({
      event: messageEvent(),
      dependencies: { now: () => NOW, launchChatTurn: launch },
    });

    expect(outcome).toEqual({ outcome: "silent", reason: "no_membership" });
    expect(launch).not.toHaveBeenCalled();
  });

  it("is silent while the workspace flag is off (decision #430)", async () => {
    await makeChatWorkspace({ bindSender: true, withFlag: false });
    const launch = launcher();

    const outcome = await applyWhatsAppNormalizedEvent({
      event: messageEvent(),
      dependencies: { now: () => NOW, launchChatTurn: launch },
    });

    expect(outcome).toEqual({ outcome: "silent", reason: "feature_disabled" });
    expect(launch).not.toHaveBeenCalled();
  });

  it("still revokes consent on a text STOP and starts no turn for it", async () => {
    const chat = await makeChatWorkspace({ bindSender: true });
    const launch = launcher();

    const outcome = await applyWhatsAppNormalizedEvent({
      event: messageEvent({
        wamid: "wamid.stop",
        eventId: "wamid.stop",
        text: "STOP",
      }),
      dependencies: { now: () => NOW, launchChatTurn: launch },
    });

    expect(outcome).toEqual({ outcome: "applied" });
    expect(launch).not.toHaveBeenCalled();
    expect((await senderBinding(chat))?.stoppedAt).not.toBeNull();
  });

  it("ignores a text message that carries no text", async () => {
    await makeChatWorkspace({ bindSender: true });
    const launch = launcher();

    const outcome = await applyWhatsAppNormalizedEvent({
      event: messageEvent({ text: undefined }),
      dependencies: { now: () => NOW, launchChatTurn: launch },
    });

    expect(outcome.outcome).toBe("unhandled");
    expect(launch).not.toHaveBeenCalled();
  });
});

describe("inbound routing — conversation continuity", () => {
  it("continues the SAME conversation for a sender's next message", async () => {
    const chat = await makeChatWorkspace({ bindSender: true });
    const launch = launcher();

    await route(chat, launch, messageEvent());
    const firstThread = await senderThread(chat);

    await route(
      chat,
      launch,
      messageEvent({ wamid: "wamid.in_2", eventId: "wamid.in_2" })
    );
    const secondThread = await senderThread(chat);

    expect(secondThread.id).toBe(firstThread.id);
    expect(secondThread.conversationId).toBe(firstThread.conversationId);
    expect(secondThread.lastInboundWamid).toBe("wamid.in_2");
    expect(launch.mock.calls.map((call) => call[0].threadModelId)).toEqual([
      firstThread.id,
      firstThread.id,
    ]);
  });

  it("continues the conversation across the 24h window (the Re-opener round trip)", async () => {
    const chat = await makeChatWorkspace({ bindSender: true });
    const launch = launcher();

    await route(chat, launch, messageEvent());
    const firstThread = await senderThread(chat);

    // 30h of silence, then the teammate answers a Re-opener.
    await route(
      chat,
      launch,
      messageEvent({
        wamid: "wamid.in_2",
        eventId: "wamid.in_2",
        timestamp: epochSeconds(T0_MS + 30 * HOUR_MS),
      })
    );

    expect((await senderThread(chat)).conversationId).toBe(
      firstThread.conversationId
    );
  });

  it("starts a NEW conversation once the sender has been idle past the horizon", async () => {
    const chat = await makeChatWorkspace({ bindSender: true });
    const launch = launcher();

    await route(chat, launch, messageEvent());
    const firstThread = await senderThread(chat);

    await route(
      chat,
      launch,
      messageEvent({
        wamid: "wamid.in_2",
        eventId: "wamid.in_2",
        timestamp: epochSeconds(
          T0_MS + WHATSAPP_CONVERSATION_IDLE_MS + SECOND_MS
        ),
      })
    );
    const secondThread = await senderThread(chat);

    expect(secondThread.id).toBe(firstThread.id);
    expect(secondThread.conversationId).not.toBe(firstThread.conversationId);
  });

  it("starts a NEW conversation when the admin re-designates the WhatsApp Agent", async () => {
    const chat = await makeChatWorkspace({ bindSender: true });
    const agent = await AgentConfigurationFactory.createTestAgent(
      chat.adminAuth,
      {
        name: "Tender Ops",
      }
    );
    const launch = launcher();

    await route(chat, launch, messageEvent());
    const firstThread = await senderThread(chat);

    const designated = await setWhatsAppAgentDesignation(chat.adminAuth, {
      agentConfigurationId: agent.sId,
    });
    expect(designated.isOk()).toBe(true);

    await route(
      chat,
      launch,
      messageEvent({
        wamid: "wamid.in_2",
        eventId: "wamid.in_2",
        timestamp: epochSeconds(T0_MS + HOUR_MS),
      })
    );
    const secondThread = await senderThread(chat);

    expect(secondThread.conversationId).not.toBe(firstThread.conversationId);
    expect(secondThread.agentConfigurationId).toBe(agent.sId);
    expect(launch.mock.calls[1]?.[0].agentConfigurationId).toBe(agent.sId);
  });

  it("does not continue a conversation the teammate deleted in the app", async () => {
    const chat = await makeChatWorkspace({ bindSender: true });
    const launch = launcher();

    await route(chat, launch, messageEvent());
    const firstThread = await senderThread(chat);
    const [conversation] = await ConversationResource.fetchByModelIds(
      chat.memberAuth,
      [firstThread.conversationId]
    );
    if (!conversation) {
      throw new Error("the cached conversation is missing");
    }
    const deleted = await deleteOrLeaveConversation(chat.memberAuth, {
      conversationId: conversation.sId,
      forceDelete: true,
    });
    expect(deleted.isOk()).toBe(true);

    await route(
      chat,
      launch,
      messageEvent({ wamid: "wamid.in_2", eventId: "wamid.in_2" })
    );

    expect((await senderThread(chat)).conversationId).not.toBe(
      firstThread.conversationId
    );
  });

  it("anchors the window on Meta's message time, and never moves it back", async () => {
    const chat = await makeChatWorkspace({ bindSender: true });
    const launch = launcher();

    await route(chat, launch, messageEvent());
    // A redelivered OLDER event (Meta retries webhooks).
    await route(
      chat,
      launch,
      messageEvent({
        wamid: "wamid.in_older",
        eventId: "wamid.in_older",
        timestamp: epochSeconds(T0_MS - HOUR_MS),
      })
    );
    expect((await senderThread(chat)).lastInboundAt.getTime()).toBe(T0_MS);

    await route(
      chat,
      launch,
      messageEvent({
        wamid: "wamid.in_3",
        eventId: "wamid.in_3",
        timestamp: epochSeconds(T0_MS + 2 * HOUR_MS),
      })
    );
    expect((await senderThread(chat)).lastInboundAt.getTime()).toBe(
      T0_MS + 2 * HOUR_MS
    );
  });

  it("loses a first-message race cleanly: continues the winner's thread and leaves no empty conversation behind", async () => {
    const chat = await makeChatWorkspace({ bindSender: true });
    // A second message from the same NEW sender races this one: its thread
    // lands first, bound to ITS conversation.
    const winner = await createConversation(chat.memberAuth, {
      title: null,
      visibility: "unlisted",
      spaceId: null,
    });
    const realMakeNew = WhatsAppChatThreadResource.makeNew.bind(
      WhatsAppChatThreadResource
    );
    vi.spyOn(WhatsAppChatThreadResource, "makeNew").mockImplementationOnce(
      async (auth, blob) => {
        const winnerThread = await realMakeNew(auth, {
          ...blob,
          conversationModelId: winner.id,
          lastInboundWamid: "wamid.in_other",
        });
        // This message's insert loses the one-thread-per-binding index, and
        // makeNew answers with the winner's thread — its documented contract.
        // (Stood in for: a real unique violation would poison the test
        // transaction; the resource's own recovery has its own test.)
        return winnerThread;
      }
    );

    await route(chat, launcher(), messageEvent());

    // The turn continues the winner's thread...
    expect((await senderThread(chat)).conversationId).toBe(winner.id);
    // ...and the conversation this message created — which no thread ended
    // up referencing — is gone: the workspace holds the winner's alone.
    expect(await ConversationResource.countForWorkspace(chat.memberAuth)).toBe(
      1
    );
  });
});

describe("inbound routing — what is handed to the turn", () => {
  it("hands a voice note over as media with its reference (the turn fetches the bytes)", async () => {
    const chat = await makeChatWorkspace({ bindSender: true });
    const launch = launcher();

    await route(
      chat,
      launch,
      messageEvent({
        wamid: "wamid.voice_1",
        eventId: "wamid.voice_1",
        type: "audio",
        text: undefined,
        media: {
          id: "1828607109004938",
          mimeType: "audio/ogg; codecs=opus",
          sha256: "zaZeb41u/huw7tpvrs1SCCxZJXL/7svxkkEyFRw4vLc=",
        },
      })
    );

    expect(launch.mock.calls[0]?.[0].inbound).toEqual(
      expect.objectContaining({
        kind: "media",
        mediaKind: "voice_note",
        text: null,
        media: {
          id: "1828607109004938",
          mimeType: "audio/ogg; codecs=opus",
          sha256: "zaZeb41u/huw7tpvrs1SCCxZJXL/7svxkkEyFRw4vLc=",
        },
      })
    );
  });

  it("hands a message it cannot read over as unsupported, naming the type", async () => {
    const chat = await makeChatWorkspace({ bindSender: true });
    const launch = launcher();

    await route(
      chat,
      launch,
      messageEvent({
        wamid: "wamid.sticker_1",
        eventId: "wamid.sticker_1",
        type: "sticker",
        text: undefined,
      })
    );

    expect(launch.mock.calls[0]?.[0].inbound).toMatchObject({
      kind: "unsupported",
      unsupportedType: "sticker",
    });
  });

  it("hands a quick-reply button tap over as text", async () => {
    const chat = await makeChatWorkspace({ bindSender: true });
    const launch = launcher();

    await route(
      chat,
      launch,
      messageEvent({
        wamid: "wamid.tap_1",
        eventId: "wamid.tap_1",
        type: "interactive",
        text: "Tell me more",
      })
    );

    expect(launch.mock.calls[0]?.[0].inbound).toMatchObject({
      kind: "text",
      text: "Tell me more",
    });
  });

  it("hands the turn over with NO conversation when no agent resolves (it owes the honest reply)", async () => {
    const chat = await makeChatWorkspace({ bindSender: true });
    const launch = launcher();

    const outcome = await applyWhatsAppNormalizedEvent({
      event: messageEvent(),
      dependencies: {
        now: () => NOW,
        launchChatTurn: launch,
        isAgentUsable: async () => false,
      },
    });

    expect(outcome).toEqual({ outcome: "enqueued" });
    expect(launch.mock.calls[0]?.[0]).toMatchObject({
      threadModelId: null,
      agentConfigurationId: null,
    });
    await expect(maybeSenderThread(chat)).resolves.toBeNull();
  });

  it("reports a turn that could not be started, and the redelivery is idempotent", async () => {
    const chat = await makeChatWorkspace({ bindSender: true });
    const down = vi.fn<WhatsAppChatTurnLauncher>(async () => false);

    const outcome = await applyWhatsAppNormalizedEvent({
      event: messageEvent(),
      dependencies: { now: () => NOW, launchChatTurn: down },
    });
    // The ingest route turns this into a 5xx so the forwarder redelivers.
    expect(outcome).toEqual({ outcome: "launch_failed" });

    // The redelivery: the same conversation, one turn.
    const launch = launcher();
    const redelivered = await applyWhatsAppNormalizedEvent({
      event: messageEvent(),
      dependencies: { now: () => NOW, launchChatTurn: launch },
    });
    expect(redelivered).toEqual({ outcome: "enqueued" });
    const thread = await senderThread(chat);
    expect(thread.lastInboundWamid).toBe("wamid.in_1");
    await expect(
      ConversationResource.fetchByModelIds(chat.memberAuth, [
        thread.conversationId,
      ])
    ).resolves.toHaveLength(1);
  });
});

// ─── helpers ─────────────────────────────────────────────────────────────────

function launcher() {
  return vi.fn<WhatsAppChatTurnLauncher>(async () => true);
}

async function route(
  chat: ChatWorkspace,
  launch: TurnLauncherMock,
  event: WhatsAppInboundMessageEventType
): Promise<void> {
  const outcome = await applyWhatsAppNormalizedEvent({
    event,
    dependencies: { now: () => NOW, launchChatTurn: launch },
  });
  expect(outcome).toEqual({ outcome: "enqueued" });
}

function senderBinding(chat: ChatWorkspace) {
  return WhatsAppPhoneBindingResource.fetchByUserAndWorkspaceModelIds(
    chat.workspace.id,
    chat.member.id
  );
}

/** The sender's thread, or null when none exists (or the binding is gone). */
async function maybeSenderThread(chat: ChatWorkspace) {
  const binding = await senderBinding(chat);
  if (!binding) {
    return null;
  }
  return WhatsAppChatThreadResource.fetchByBindingModelId(
    chat.memberAuth,
    binding.id
  );
}

/** The sender's thread; a test using this expects one to exist. */
async function senderThread(chat: ChatWorkspace) {
  const thread = await maybeSenderThread(chat);
  if (!thread) {
    throw new Error("expected the sender to have a thread");
  }
  return thread;
}

/** A workspace with a connected WhatsApp number, an admin and a teammate. */
async function makeChatWorkspace({
  bindSender = false,
  consentSource = "admin_attestation",
  withFlag = true,
}: {
  bindSender?: boolean;
  consentSource?: "admin_attestation" | null;
  withFlag?: boolean;
} = {}): Promise<ChatWorkspace> {
  const workspace = await WorkspaceFactory.basic();
  await GroupFactory.defaults(workspace);
  if (withFlag) {
    await FeatureFlagResource.enable(workspace, "whatsapp_integration");
  }

  const admin = await UserFactory.basic();
  await MembershipFactory.associate(workspace, admin, { role: "admin" });
  const adminAuth = await Authenticator.fromUserIdAndWorkspaceId(
    admin.sId,
    workspace.sId
  );

  const member = await UserFactory.basic();
  await MembershipFactory.associate(workspace, member, { role: "user" });
  const memberAuth = await Authenticator.fromUserIdAndWorkspaceId(
    member.sId,
    workspace.sId
  );

  const connection = await WhatsAppConnectionResource.makeNew(adminAuth, {
    wabaId: "waba_test",
    phoneNumberId: CONNECTED_PHONE_NUMBER_ID,
    displayPhoneNumber: "+1 555-168-4515",
    verifiedName: "Prossima Test",
    oauthConnectionId: "con_test",
    catalogState: [],
  });
  if (connection.isErr()) {
    throw new Error(`connection setup failed: ${connection.error.message}`);
  }

  if (bindSender) {
    const binding = await addWhatsAppPhoneBinding(adminAuth, {
      userId: member.sId,
      phoneNumber: SENDER_PHONE,
      consentSource,
    });
    if (binding.isErr()) {
      throw new Error(`binding setup failed: ${binding.error.message}`);
    }
  }

  return { workspace, adminAuth, memberAuth, member };
}
