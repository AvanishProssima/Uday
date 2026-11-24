import { archiveAgentConfiguration } from "@app/lib/api/assistant/configuration/agent";
import { updateAgentMessageWithFinalStatus } from "@app/lib/api/assistant/conversation";
import {
  fetchConversationMessages,
  renderConversationMessagesByModelIds,
} from "@app/lib/api/assistant/messages";
import { Authenticator } from "@app/lib/auth";
import { AgentStepContentResource } from "@app/lib/resources/agent_step_content_resource";
import { ConversationResource } from "@app/lib/resources/conversation_resource";
import { WhatsAppChatThreadResource } from "@app/lib/resources/whatsapp_chat_thread_resource";
import { WhatsAppConnectionResource } from "@app/lib/resources/whatsapp_connection_resource";
import { WhatsAppPhoneBindingResource } from "@app/lib/resources/whatsapp_phone_binding_resource";
import { WhatsAppSendLedgerResource } from "@app/lib/resources/whatsapp_send_ledger_resource";
import { transcribeFile } from "@app/lib/utils/transcribe_service";
import type { WhatsAppChatInbound } from "@app/lib/whatsapp/chat_inbound";
import { classifyInboundWhatsAppMessage } from "@app/lib/whatsapp/chat_inbound";
import {
  WHATSAPP_REPLY_MAX_CHUNKS,
  WHATSAPP_TEXT_MAX_LENGTH,
} from "@app/lib/whatsapp/chat_text";
import {
  deliverWhatsAppAgentReply,
  deliverWhatsAppSystemReply,
  markWhatsAppInboundReadWithTyping,
  postInboundToWhatsAppAgent,
  prepareInboundWhatsAppMedia,
  readWhatsAppConversationTurnState,
  readWhatsAppTurnOutcome,
  revokeWhatsAppConsentForTranscribedStop,
  whatsappReplyChunkDedupeKey,
} from "@app/lib/whatsapp/chat_turn";
import { WHATSAPP_FREE_FORM_WINDOW_MS } from "@app/lib/whatsapp/chat_window";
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
import { launchAgentLoopWorkflow } from "@app/temporal/agent_loop/client";
import { AgentConfigurationFactory } from "@app/tests/utils/AgentConfigurationFactory";
import { FeatureFlagFactory } from "@app/tests/utils/FeatureFlagFactory";
import { GroupFactory } from "@app/tests/utils/GroupFactory";
import { MembershipFactory } from "@app/tests/utils/MembershipFactory";
import { fileStorageMock } from "@app/tests/utils/mocks/file_storage";
import { UserFactory } from "@app/tests/utils/UserFactory";
import { WorkspaceFactory } from "@app/tests/utils/WorkspaceFactory";
import {
  type CapturedGraphRequest,
  stubWhatsAppGraphFetchSequence,
} from "@app/tests/utils/whatsapp_test_utils";
import {
  type AgentMessageType,
  isAgentMessageType,
  type LightMessageType,
  type UserMessageTypeWithContentFragments,
} from "@app/types/assistant/conversation";
import type { ModelId } from "@app/types/shared/model_id";
import type { WorkspaceType } from "@app/types/user";
import type { WhatsAppInboundMessageEventType } from "@app/types/whatsapp";
import { afterEach, describe, expect, it, vi } from "vitest";

// The agent loop runs in Temporal (unreachable in tests): its launch and the
// event publishing it triggers are stood in for, as the conversation suite
// does. The turn's own reads then see the REAL stored messages.
vi.mock("@app/temporal/agent_loop/client", () => ({
  launchAgentLoopWorkflow: vi.fn(),
  launchCompactionWorkflow: vi.fn(),
}));
vi.mock("@app/lib/api/assistant/streaming/events", () => ({
  publishAgentMessagesEvents: vi.fn(),
  publishConversationEvent: vi.fn(),
  publishMessageEventsOnMessagePostOrEdit: vi.fn(),
}));
vi.mock("@app/lib/api/assistant/pubsub", () => ({
  gracefullyStopAgentLoop: vi.fn(),
}));
vi.mock("@app/lib/api/assistant/conversation/content_fragment", () => ({
  getContentFragmentBlob: vi.fn(),
}));

// The OAuth token hop resolves through the core API (unreachable in tests).
vi.mock("@app/types/oauth/oauth_api", async (importOriginal) => {
  const actual =
    await importOriginal<typeof import("@app/types/oauth/oauth_api")>();
  const { Ok } = await import("@app/types/shared/result");
  class FakeOAuthAPI {
    async getAccessToken() {
      return new Ok({ access_token: "test-access-token" });
    }
  }
  return { ...actual, OAuthAPI: FakeOAuthAPI };
});

// The upload pipeline's transcription switch. OFF unless a test turns it
// on: with no managed key the pipeline stores the audio and writes no
// transcript — the configuration under which a voice note must be refused.
const transcription = vi.hoisted(() => ({ enabled: false }));
vi.mock("@app/types/api/credentials", async (importOriginal) => {
  const mod =
    await importOriginal<typeof import("@app/types/api/credentials")>();
  return {
    ...mod,
    udayManagedServiceCredentials: () => ({
      ...mod.udayManagedServiceCredentials(),
      ELEVENLABS_API_KEY: transcription.enabled
        ? "test-elevenlabs-key"
        : undefined,
    }),
  };
});
// The transcriber (a third-party call): answers a transcript.
vi.mock("@app/lib/utils/transcribe_service", async (importOriginal) => {
  const mod =
    await importOriginal<typeof import("@app/lib/utils/transcribe_service")>();
  const { Ok } = await import("@app/types/shared/result");
  return {
    ...mod,
    transcribeFile: vi.fn(async () => new Ok("Stop.")),
  };
});

/**
 * One two-way chat turn (ticket #462), at its lib seam: the inbound is
 * posted to the WhatsApp Agent's conversation, the turn waits on the stored
 * agent message, and the answer goes back on WhatsApp — chunked, behind the
 * 24h window, with the Re-opener when the window has closed. Real gates,
 * real conversation store, the reload renderer; Temporal, the token hop and
 * the Graph edge are the only stand-ins. Fixed instants — no wall clock.
 */

const PHONE_NUMBER_ID = "109876543210987";
const SENDER_PHONE = "919876543210";
/** The inbound every turn of this suite answers. */
const INBOUND_WAMID = "wamid.in_1";
const SECOND_MS = 1_000;
const MINUTE_MS = 60 * SECOND_MS;
const HOUR_MS = 60 * MINUTE_MS;
// Mon, 23 Nov 2026, 10:00:00 UTC — the teammate's inbound (Meta's time).
const T0_MS = Date.UTC(2026, 10, 23, 10, 0, 0);
const NOW = new Date(T0_MS + 2 * MINUTE_MS);
// Outside the 24h window.
const AFTER_WINDOW = new Date(T0_MS + WHATSAPP_FREE_FORM_WINDOW_MS + MINUTE_MS);

const TEXT_ANSWER = "The GST certificate was filed on Tuesday.";

type TestUser = Awaited<ReturnType<typeof UserFactory.basic>>;

interface TurnWorkspace {
  workspace: WorkspaceType;
  adminAuth: Authenticator;
  /** The TEAMMATE's Authenticator — the identity a turn runs as. */
  memberAuth: Authenticator;
  member: TestUser;
  agent: Awaited<ReturnType<typeof AgentConfigurationFactory.createTestAgent>>;
  /** Routed the inbound: the thread and the conversation exist. */
  threadModelId: number;
  conversationId: string;
  conversationModelId: number;
  inbound: WhatsAppChatTurnArgs["inbound"];
}

function inboundEvent(
  overrides: Partial<WhatsAppInboundMessageEventType> = {}
): WhatsAppInboundMessageEventType {
  return {
    kind: "message",
    eventId: INBOUND_WAMID,
    phoneNumberId: PHONE_NUMBER_ID,
    wamid: INBOUND_WAMID,
    waId: SENDER_PHONE,
    type: "text",
    timestamp: String(T0_MS / 1_000),
    text: "where does the GST certificate stand?",
    ...overrides,
  };
}

const accepted = (wamid: string) => ({ body: { messages: [{ id: wamid }] } });
const graphError = (code: number) => ({
  body: {
    error: {
      message: `mock graph error ${code}`,
      type: "OAuthException",
      code,
    },
  },
  status: 400,
});

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}

/** Every request to the messages endpoint, optionally of one `type`. */
function sends(requests: CapturedGraphRequest[], type?: string) {
  return requests.filter((request) => {
    const body = request.body;
    return (
      isRecord(body) &&
      "messaging_product" in body &&
      (type === undefined || body.type === type)
    );
  });
}

/** The text of a `text` send, or null if the request is not one. */
function sentText(request: CapturedGraphRequest): string | null {
  const body = request.body;
  if (
    !isRecord(body) ||
    body.type !== "text" ||
    !isRecord(body.text) ||
    typeof body.text.body !== "string"
  ) {
    return null;
  }
  return body.text.body;
}

/** The body text of an `interactive` (button) send, or null if not one. */
function sentInteractiveText(request: CapturedGraphRequest): string | null {
  const body = request.body;
  if (
    !isRecord(body) ||
    body.type !== "interactive" ||
    !isRecord(body.interactive) ||
    !isRecord(body.interactive.body) ||
    typeof body.interactive.body.text !== "string"
  ) {
    return null;
  }
  return body.interactive.body.text;
}

function isLightUserMessage(
  message: LightMessageType
): message is UserMessageTypeWithContentFragments {
  return message.type === "user_message";
}

/**
 * The teammate's user message as the conversation lists it — the light page
 * carries its context and its user.
 */
async function postedUserMessage(
  turn: TurnWorkspace
): Promise<UserMessageTypeWithContentFragments> {
  const userMessage = (await conversationMessages(turn)).find(
    isLightUserMessage
  );
  if (!userMessage) {
    throw new Error("the user message is missing");
  }
  return userMessage;
}

/** The one request expected, or the test stops here. */
function only<T>(items: readonly T[]): T {
  if (items.length !== 1) {
    throw new Error(`expected exactly one item, got ${items.length}`);
  }
  return items[0];
}

/** The JSON body of a request, for shape assertions (null when not an object). */
function requestBody(request: CapturedGraphRequest): unknown {
  return request.body;
}

async function conversationMessages(
  turn: Pick<TurnWorkspace, "memberAuth" | "conversationId">
): Promise<LightMessageType[]> {
  const page = await fetchConversationMessages(turn.memberAuth, {
    conversationId: turn.conversationId,
    limit: 50,
    lastRank: null,
    viewType: "light",
  });
  if (page.isErr()) {
    throw new Error(`conversation read failed: ${page.error.message}`);
  }
  return page.value.messages;
}

/** The agent loop finishing: its step content, then its terminal status. */
async function finishAgentMessage(
  turn: TurnWorkspace,
  messageModelIds: ModelId[],
  {
    text,
    status = "succeeded",
  }: { text: string | null; status?: "succeeded" | "failed" | "cancelled" }
): Promise<void> {
  const conversation = await ConversationResource.fetchById(
    turn.memberAuth,
    turn.conversationId
  );
  if (!conversation) {
    throw new Error("the conversation is missing");
  }
  const rendered = await renderConversationMessagesByModelIds(
    turn.memberAuth,
    conversation,
    messageModelIds
  );
  if (rendered.isErr()) {
    throw new Error(`render failed: ${rendered.error.name}`);
  }
  const agentMessage: AgentMessageType | undefined =
    rendered.value.find(isAgentMessageType);
  if (!agentMessage) {
    throw new Error("the agent message is missing");
  }
  if (text !== null) {
    await AgentStepContentResource.createNewVersion({
      workspaceId: turn.workspace.id,
      agentMessageId: agentMessage.agentMessageId,
      step: 0,
      index: 0,
      type: "text_content",
      value: { type: "text_content", value: text },
    });
  }
  await updateAgentMessageWithFinalStatus(turn.memberAuth, {
    conversation: conversation.toJSON(),
    agentMessage,
    status,
  });
}

async function postedTurn(turn: TurnWorkspace): Promise<ModelId[]> {
  const posted = await postInboundToWhatsAppAgent({
    auth: turn.memberAuth,
    threadModelId: turn.threadModelId,
    agentConfigurationId: turn.agent.sId,
    inbound: turn.inbound,
    contentFragments: [],
    now: NOW,
  });
  if (posted.kind !== "posted") {
    throw new Error(`the inbound was not posted: ${posted.kind}`);
  }
  return posted.messageModelIds;
}

async function makeTurnWorkspace(): Promise<TurnWorkspace> {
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
  const connection = await WhatsAppConnectionResource.makeNew(adminAuth, {
    wabaId: "waba_test",
    phoneNumberId: PHONE_NUMBER_ID,
    displayPhoneNumber: "+1 555-168-4515",
    verifiedName: "Prossima Test",
    oauthConnectionId: "con_test",
    catalogState: [],
  });
  if (connection.isErr()) {
    throw new Error(`connection setup failed: ${connection.error.message}`);
  }
  const binding = await addWhatsAppPhoneBinding(adminAuth, {
    userId: member.sId,
    phoneNumber: SENDER_PHONE,
    consentSource: "admin_attestation",
  });
  if (binding.isErr()) {
    throw new Error(`binding setup failed: ${binding.error.message}`);
  }
  // A workspace agent is designated so the turn does not hinge on globals.
  const agent = await AgentConfigurationFactory.createTestAgent(adminAuth, {
    name: "Tender Ops",
  });
  const designated = await setWhatsAppAgentDesignation(adminAuth, {
    agentConfigurationId: agent.sId,
  });
  if (designated.isErr()) {
    throw new Error(`designation failed: ${designated.error.message}`);
  }

  // The inbound is ROUTED for real (the ingest path): thread + conversation.
  const event = inboundEvent();
  const routed = await applyWhatsAppNormalizedEvent({
    event,
    dependencies: {
      now: () => NOW,
      launchChatTurn: vi.fn<WhatsAppChatTurnLauncher>(async () => true),
    },
  });
  if (routed.outcome !== "enqueued") {
    throw new Error(`the inbound was not routed: ${JSON.stringify(routed)}`);
  }
  const bindingRow =
    await WhatsAppPhoneBindingResource.fetchByUserAndWorkspaceModelIds(
      workspace.id,
      member.id
    );
  const thread = bindingRow
    ? await WhatsAppChatThreadResource.fetchByBindingModelId(
        memberAuth,
        bindingRow.id
      )
    : null;
  if (!thread) {
    throw new Error("the routed inbound left no thread");
  }
  const [conversation] = await ConversationResource.fetchByModelIds(
    memberAuth,
    [thread.conversationId]
  );
  if (!conversation) {
    throw new Error("the routed inbound left no conversation");
  }
  const inbound = classifyInboundWhatsAppMessage(event);
  if (!inbound) {
    throw new Error("the inbound did not classify");
  }
  return {
    workspace,
    adminAuth,
    memberAuth,
    member,
    agent,
    threadModelId: thread.id,
    conversationId: conversation.sId,
    conversationModelId: conversation.id,
    inbound,
  };
}

describe("postInboundToWhatsAppAgent", () => {
  it("posts the teammate's message into the conversation, mentioning the agent, and returns the message to wait for", async () => {
    const turn = await makeTurnWorkspace();
    vi.mocked(launchAgentLoopWorkflow).mockClear();

    const posted = await postInboundToWhatsAppAgent({
      auth: turn.memberAuth,
      threadModelId: turn.threadModelId,
      agentConfigurationId: turn.agent.sId,
      inbound: turn.inbound,
      contentFragments: [],
      now: NOW,
    });

    expect(posted.kind).toBe("posted");
    if (posted.kind !== "posted") {
      return;
    }
    expect(posted.messageModelIds).toHaveLength(1);

    const userMessage = await postedUserMessage(turn);
    expect(userMessage.content).toContain(
      "where does the GST certificate stand?"
    );
    expect(userMessage.content).toContain(turn.agent.name);
    // Attributed to WhatsApp — so analytics, usage and notifications treat
    // it as the channel it came from — and to the teammate themselves.
    expect(userMessage.context.origin).toBe("whatsapp");
    expect(userMessage.user?.sId).toBe(turn.member.sId);
    // The agent was started (its own workflow), exactly once.
    expect(launchAgentLoopWorkflow).toHaveBeenCalledTimes(1);
  });

  it("does NOT post when the 24h window is closed — no agent run to spend credits on an undeliverable answer", async () => {
    const turn = await makeTurnWorkspace();
    vi.mocked(launchAgentLoopWorkflow).mockClear();

    const posted = await postInboundToWhatsAppAgent({
      auth: turn.memberAuth,
      threadModelId: turn.threadModelId,
      agentConfigurationId: turn.agent.sId,
      inbound: turn.inbound,
      contentFragments: [],
      now: AFTER_WINDOW,
    });

    expect(posted).toEqual({ kind: "window_closed" });
    expect(launchAgentLoopWorkflow).not.toHaveBeenCalled();
    expect(await conversationMessages(turn)).toHaveLength(0);
  });

  it("answers agent_unavailable when the designated agent was archived after routing", async () => {
    const turn = await makeTurnWorkspace();
    await archiveAgentConfiguration(turn.adminAuth, turn.agent.sId);

    const posted = await postInboundToWhatsAppAgent({
      auth: turn.memberAuth,
      threadModelId: turn.threadModelId,
      agentConfigurationId: turn.agent.sId,
      inbound: turn.inbound,
      contentFragments: [],
      now: NOW,
    });

    expect(posted).toEqual({ kind: "agent_unavailable" });
    expect(await conversationMessages(turn)).toHaveLength(0);
  });
});

describe("readWhatsAppConversationTurnState (one turn at a time per sender)", () => {
  it("is busy while the agent is answering and idle once it has finished", async () => {
    const turn = await makeTurnWorkspace();
    expect(
      await readWhatsAppConversationTurnState({
        auth: turn.memberAuth,
        conversationModelId: turn.conversationModelId,
      })
    ).toBe("idle");

    const messageModelIds = await postedTurn(turn);
    expect(
      await readWhatsAppConversationTurnState({
        auth: turn.memberAuth,
        conversationModelId: turn.conversationModelId,
      })
    ).toBe("busy");

    await finishAgentMessage(turn, messageModelIds, { text: TEXT_ANSWER });
    expect(
      await readWhatsAppConversationTurnState({
        auth: turn.memberAuth,
        conversationModelId: turn.conversationModelId,
      })
    ).toBe("idle");
  });

  it("is gone once the conversation no longer exists", async () => {
    const turn = await makeTurnWorkspace();
    expect(
      await readWhatsAppConversationTurnState({
        auth: turn.memberAuth,
        conversationModelId: turn.conversationModelId + 1_000_000,
      })
    ).toBe("gone");
  });
});

describe("readWhatsAppTurnOutcome (waiting for the agent)", () => {
  const read = (turn: TurnWorkspace, messageModelIds: ModelId[]) =>
    readWhatsAppTurnOutcome({
      auth: turn.memberAuth,
      conversationModelId: turn.conversationModelId,
      messageModelIds,
    });

  it("reads running while the agent is still answering", async () => {
    const turn = await makeTurnWorkspace();
    expect(await read(turn, await postedTurn(turn))).toEqual({
      kind: "running",
    });
  });

  it("reads the agent's final answer — the same body a page reload renders", async () => {
    const turn = await makeTurnWorkspace();
    const messageModelIds = await postedTurn(turn);
    await finishAgentMessage(turn, messageModelIds, { text: TEXT_ANSWER });

    expect(await read(turn, messageModelIds)).toEqual({
      kind: "finished",
      text: TEXT_ANSWER,
      status: "succeeded",
    });
  });

  it("reports a failed agent without inventing an answer", async () => {
    const turn = await makeTurnWorkspace();
    const messageModelIds = await postedTurn(turn);
    await finishAgentMessage(turn, messageModelIds, {
      text: null,
      status: "failed",
    });

    expect(await read(turn, messageModelIds)).toEqual({
      kind: "finished",
      text: null,
      status: "failed",
    });
  });

  it("reports a cancelled agent as stopped", async () => {
    const turn = await makeTurnWorkspace();
    const messageModelIds = await postedTurn(turn);
    await finishAgentMessage(turn, messageModelIds, {
      text: null,
      status: "cancelled",
    });

    expect(await read(turn, messageModelIds)).toMatchObject({
      kind: "finished",
      status: "stopped",
    });
  });
});

describe("markWhatsAppInboundReadWithTyping", () => {
  it("marks the inbound read and shows the typing indicator in ONE call, through the real gates", async () => {
    const turn = await makeTurnWorkspace();
    const { requests } = stubWhatsAppGraphFetchSequence([
      { body: { success: true } },
    ]);

    const marked = await markWhatsAppInboundReadWithTyping({
      auth: turn.memberAuth,
      wamid: INBOUND_WAMID,
    });

    expect(marked).toBe("marked");
    expect(requests).toHaveLength(1);
    expect(requests[0]?.body).toEqual({
      messaging_product: "whatsapp",
      status: "read",
      message_id: INBOUND_WAMID,
      typing_indicator: { type: "text" },
    });
  });
});

describe("deliverWhatsAppAgentReply", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("sends a short answer as one message", async () => {
    const turn = await makeTurnWorkspace();
    const { requests } = stubWhatsAppGraphFetchSequence([
      accepted("wamid.out_1"),
    ]);

    const delivery = await deliverWhatsAppAgentReply({
      auth: turn.memberAuth,
      threadModelId: turn.threadModelId,
      inboundWamid: INBOUND_WAMID,
      text: "Filed on Tuesday.",
      now: NOW,
    });

    expect(delivery).toEqual({
      kind: "delivered",
      wamids: ["wamid.out_1"],
      truncated: false,
    });
    const request = only(sends(requests));
    expect(request.url).toContain(`/${PHONE_NUMBER_ID}/messages`);
    expect(requestBody(request)).toMatchObject({ to: "+919876543210" });
  });

  it("chunks a long answer under the 4,096-character limit and puts the quick replies on the LAST chunk", async () => {
    const turn = await makeTurnWorkspace();
    // Three paragraphs of ~3,500 characters — each fits ONE message.
    const paragraphs = ["first", "second", "third"].map((word) =>
      `${word} ${"detail ".repeat(500)}`.trim()
    );
    const text = paragraphs.join("\n\n");
    const { requests } = stubWhatsAppGraphFetchSequence([
      accepted("wamid.out_1"),
      accepted("wamid.out_2"),
      accepted("wamid.out_3"),
    ]);

    const delivery = await deliverWhatsAppAgentReply({
      auth: turn.memberAuth,
      threadModelId: turn.threadModelId,
      inboundWamid: INBOUND_WAMID,
      text,
      now: NOW,
      pauseBetweenChunksMs: 0,
    });

    expect(delivery).toEqual({
      kind: "delivered",
      wamids: ["wamid.out_1", "wamid.out_2", "wamid.out_3"],
      truncated: false,
    });
    // Three chunks: two plain, the last one carrying the buttons.
    const textSends = sends(requests, "text");
    const buttonSend = only(sends(requests, "interactive"));
    expect(textSends).toHaveLength(2);
    const messageTexts = [
      ...textSends.map((request) => sentText(request)),
      sentInteractiveText(buttonSend),
    ];
    for (const messageText of messageTexts) {
      expect(messageText).not.toBeNull();
      expect(messageText?.length ?? 0).toBeLessThanOrEqual(
        WHATSAPP_TEXT_MAX_LENGTH
      );
    }
    // Nothing was lost.
    expect(messageTexts.join("")).toBe(text);
  });

  it("sends the last chunk as PLAIN TEXT when Meta rejects the button message (the answer is never lost to a button)", async () => {
    const turn = await makeTurnWorkspace();
    const { requests } = stubWhatsAppGraphFetchSequence([
      graphError(131048),
      accepted("wamid.out_1"),
    ]);

    const delivery = await deliverWhatsAppAgentReply({
      auth: turn.memberAuth,
      threadModelId: turn.threadModelId,
      inboundWamid: INBOUND_WAMID,
      text: "Filed on Tuesday.",
      now: NOW,
    });

    expect(delivery.kind).toBe("delivered");
    expect(sends(requests, "interactive")).toHaveLength(1);
    expect(requestBody(only(sends(requests, "text")))).toMatchObject({
      text: { body: "Filed on Tuesday." },
    });
  });

  it("cuts an over-long answer at the chunk cap and says so in the last message", async () => {
    const turn = await makeTurnWorkspace();
    const text = Array.from(
      { length: WHATSAPP_REPLY_MAX_CHUNKS + 3 },
      (_, index) => `para ${index} ${"x".repeat(4_200)}`
    ).join("\n\n");
    stubWhatsAppGraphFetchSequence(
      Array.from({ length: WHATSAPP_REPLY_MAX_CHUNKS }, (_, index) =>
        accepted(`wamid.out_${index}`)
      )
    );

    const delivery = await deliverWhatsAppAgentReply({
      auth: turn.memberAuth,
      threadModelId: turn.threadModelId,
      inboundWamid: INBOUND_WAMID,
      text,
      now: NOW,
      pauseBetweenChunksMs: 0,
      quickReplies: null,
    });

    expect(delivery).toMatchObject({ kind: "delivered", truncated: true });
    if (delivery.kind !== "delivered") {
      return;
    }
    expect(delivery.wamids).toHaveLength(WHATSAPP_REPLY_MAX_CHUNKS);
  });

  it("sends NOTHING free-form outside the window — the Re-opener template goes instead", async () => {
    const turn = await makeTurnWorkspace();
    const { requests } = stubWhatsAppGraphFetchSequence([
      accepted("wamid.reopener_1"),
    ]);

    const delivery = await deliverWhatsAppAgentReply({
      auth: turn.memberAuth,
      threadModelId: turn.threadModelId,
      inboundWamid: INBOUND_WAMID,
      text: TEXT_ANSWER,
      now: AFTER_WINDOW,
    });

    expect(delivery).toEqual({ kind: "reopened", wamid: "wamid.reopener_1" });
    expect(sends(requests, "text")).toHaveLength(0);
    expect(sends(requests, "interactive")).toHaveLength(0);
    const template = only(sends(requests, "template"));
    expect(requestBody(template)).toMatchObject({
      template: { name: "chat_reopener" },
    });
  });

  it("sends the Re-opener when Meta rejects the reply with 131047 at the HTTP layer", async () => {
    const turn = await makeTurnWorkspace();
    const { requests } = stubWhatsAppGraphFetchSequence([
      graphError(131047),
      accepted("wamid.reopener_1"),
    ]);

    const delivery = await deliverWhatsAppAgentReply({
      auth: turn.memberAuth,
      threadModelId: turn.threadModelId,
      inboundWamid: INBOUND_WAMID,
      text: TEXT_ANSWER,
      now: NOW,
      quickReplies: null,
    });

    expect(delivery).toEqual({ kind: "reopened", wamid: "wamid.reopener_1" });
    // One refused free-form attempt, then the template — never a second
    // free-form try.
    expect(sends(requests, "text")).toHaveLength(1);
    expect(sends(requests, "template")).toHaveLength(1);
  });

  it("does not re-send a refused BUTTON message as plain text when the refusal is the window (131047)", async () => {
    const turn = await makeTurnWorkspace();
    const { requests } = stubWhatsAppGraphFetchSequence([
      graphError(131047),
      accepted("wamid.reopener_1"),
    ]);

    // The answer is short, so it goes out as ONE button message.
    const delivery = await deliverWhatsAppAgentReply({
      auth: turn.memberAuth,
      threadModelId: turn.threadModelId,
      inboundWamid: INBOUND_WAMID,
      text: TEXT_ANSWER,
      now: NOW,
    });

    expect(delivery).toEqual({ kind: "reopened", wamid: "wamid.reopener_1" });
    // The button message IS the one free-form attempt: a closed window
    // refuses plain text just the same, so there is no plain-text retry.
    expect(sends(requests, "interactive")).toHaveLength(1);
    expect(sends(requests, "text")).toHaveLength(0);
    expect(sends(requests, "template")).toHaveLength(1);
  });

  it("sends nothing to a teammate who texted STOP while the agent was working", async () => {
    const turn = await makeTurnWorkspace();
    await applyWhatsAppStop({
      workspace: { sId: turn.workspace.sId, id: turn.workspace.id },
      waId: SENDER_PHONE,
      source: "stop_inbound",
    });
    const { requests } = stubWhatsAppGraphFetchSequence([]);

    const delivery = await deliverWhatsAppAgentReply({
      auth: turn.memberAuth,
      threadModelId: turn.threadModelId,
      inboundWamid: INBOUND_WAMID,
      text: TEXT_ANSWER,
      now: NOW,
    });

    expect(delivery).toEqual({ kind: "skipped", reason: "stop_listed" });
    expect(requests).toHaveLength(0);
  });

  it("records the reply on the send ledger (the cap counts it, receipts can find it) — under the chunk's fire-once key", async () => {
    const turn = await makeTurnWorkspace();
    stubWhatsAppGraphFetchSequence([accepted("wamid.ledger_1")]);

    await deliverWhatsAppAgentReply({
      auth: turn.memberAuth,
      threadModelId: turn.threadModelId,
      inboundWamid: INBOUND_WAMID,
      text: "Filed on Tuesday.",
      now: NOW,
      quickReplies: null,
    });

    const row = await WhatsAppSendLedgerResource.fetchByWamid("wamid.ledger_1");
    expect(row?.kind).toBe("chat_reply");
    expect(row?.dedupeKey).toBe(whatsappReplyChunkDedupeKey(INBOUND_WAMID, 0));
  });

  it("turns an agent's mention of another agent into its name — never the app's mention syntax", async () => {
    const turn = await makeTurnWorkspace();
    const { requests } = stubWhatsAppGraphFetchSequence([
      accepted("wamid.out_1"),
    ]);

    const delivery = await deliverWhatsAppAgentReply({
      auth: turn.memberAuth,
      threadModelId: turn.threadModelId,
      inboundWamid: INBOUND_WAMID,
      text: "Handing this to :mention[Pricing Analyst]{sId=pricing} now.",
      now: NOW,
      quickReplies: null,
    });

    expect(delivery.kind).toBe("delivered");
    expect(sentText(only(sends(requests)))).toBe(
      "Handing this to @Pricing Analyst now."
    );
  });

  it("is fire-once per chunk: a delivery retried after its chunks went out sends nothing again", async () => {
    const turn = await makeTurnWorkspace();
    // Two chunks — and NOTHING left for a third request to consume.
    const { requests } = stubWhatsAppGraphFetchSequence([
      accepted("wamid.out_1"),
      accepted("wamid.out_2"),
    ]);
    const text = ["first", "second"]
      .map((word) => `${word} ${"detail ".repeat(500)}`.trim())
      .join("\n\n");
    const deliveryArgs = {
      auth: turn.memberAuth,
      threadModelId: turn.threadModelId,
      inboundWamid: INBOUND_WAMID,
      text,
      now: NOW,
      quickReplies: null,
      pauseBetweenChunksMs: 0,
    };

    expect(await deliverWhatsAppAgentReply(deliveryArgs)).toEqual({
      kind: "delivered",
      wamids: ["wamid.out_1", "wamid.out_2"],
      truncated: false,
    });

    // The retry: the activity re-runs end to end, because the worker was
    // lost after the sends and before the result reached Temporal.
    expect(await deliverWhatsAppAgentReply(deliveryArgs)).toEqual({
      kind: "delivered",
      wamids: ["wamid.out_1", "wamid.out_2"],
      truncated: false,
    });
    expect(requests).toHaveLength(2);
  });

  it("a retried delivery sends only what the failed one left unsent", async () => {
    const turn = await makeTurnWorkspace();
    const { requests } = stubWhatsAppGraphFetchSequence([
      accepted("wamid.out_1"),
      // The second chunk is refused: this delivery fails after ONE send.
      graphError(2),
      // The retry's single send.
      accepted("wamid.out_2"),
    ]);
    const text = ["first", "second"]
      .map((word) => `${word} ${"detail ".repeat(500)}`.trim())
      .join("\n\n");
    const deliveryArgs = {
      auth: turn.memberAuth,
      threadModelId: turn.threadModelId,
      inboundWamid: INBOUND_WAMID,
      text,
      now: NOW,
      quickReplies: null,
      pauseBetweenChunksMs: 0,
    };

    expect((await deliverWhatsAppAgentReply(deliveryArgs)).kind).toBe("failed");
    expect(requests).toHaveLength(2);

    expect(await deliverWhatsAppAgentReply(deliveryArgs)).toEqual({
      kind: "delivered",
      wamids: ["wamid.out_1", "wamid.out_2"],
      truncated: false,
    });
    // The first chunk was NOT sent a second time.
    expect(requests).toHaveLength(3);
  });
});

describe("deliverWhatsAppSystemReply (the honest replies)", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("sends one honest message inside the window, with no thread at all", async () => {
    const turn = await makeTurnWorkspace();
    const { requests } = stubWhatsAppGraphFetchSequence([
      accepted("wamid.sys_1"),
    ]);

    const delivery = await deliverWhatsAppSystemReply({
      auth: turn.memberAuth,
      threadModelId: null,
      inboundWamid: INBOUND_WAMID,
      inboundAtISO: new Date(T0_MS).toISOString(),
      now: NOW,
      text: "Uday could not answer your message.",
    });

    expect(delivery).toEqual({ kind: "sent", wamid: "wamid.sys_1" });
    expect(requests).toHaveLength(1);
  });

  it("sends no system reply outside the window — there is nothing a free-form notice could ride", async () => {
    const turn = await makeTurnWorkspace();
    const { requests } = stubWhatsAppGraphFetchSequence([]);

    const delivery = await deliverWhatsAppSystemReply({
      auth: turn.memberAuth,
      threadModelId: turn.threadModelId,
      inboundWamid: INBOUND_WAMID,
      inboundAtISO: new Date(T0_MS).toISOString(),
      now: AFTER_WINDOW,
      text: "Uday could not answer your message.",
    });

    expect(delivery).toEqual({ kind: "skipped", reason: "window_closed" });
    expect(requests).toHaveLength(0);
  });

  it("anchors the window on the thread's last inbound when there is one", async () => {
    const turn = await makeTurnWorkspace();
    // The thread's anchor is T0; a LATER inbound time on the args must not
    // be used to open a window the sender does not have.
    const { requests } = stubWhatsAppGraphFetchSequence([]);
    const delivery = await deliverWhatsAppSystemReply({
      auth: turn.memberAuth,
      threadModelId: turn.threadModelId,
      inboundWamid: INBOUND_WAMID,
      inboundAtISO: new Date(T0_MS + 20 * HOUR_MS).toISOString(),
      now: AFTER_WINDOW,
      text: "Uday could not answer your message.",
    });
    expect(delivery).toEqual({ kind: "skipped", reason: "window_closed" });
    expect(requests).toHaveLength(0);
  });

  it("is fire-once for the inbound: a retried delivery sends nothing again", async () => {
    const turn = await makeTurnWorkspace();
    // One answer — and NOTHING left for a second request to consume.
    const { requests } = stubWhatsAppGraphFetchSequence([
      accepted("wamid.sys_1"),
    ]);
    const deliveryArgs = {
      auth: turn.memberAuth,
      threadModelId: null,
      inboundWamid: INBOUND_WAMID,
      inboundAtISO: new Date(T0_MS).toISOString(),
      now: NOW,
      text: "Uday could not answer your message.",
    };

    expect(await deliverWhatsAppSystemReply(deliveryArgs)).toEqual({
      kind: "sent",
      wamid: "wamid.sys_1",
    });
    // The retry answers with the message that went out — and sends nothing.
    expect(await deliverWhatsAppSystemReply(deliveryArgs)).toEqual({
      kind: "sent",
      wamid: "wamid.sys_1",
    });
    expect(requests).toHaveLength(1);
  });
});

describe("revokeWhatsAppConsentForTranscribedStop (STOP by voice note — probe finding F5)", () => {
  it("revokes consent through the consent seam, recording the transcribed source and the BSUID", async () => {
    const turn = await makeTurnWorkspace();

    const applied = await revokeWhatsAppConsentForTranscribedStop({
      auth: turn.memberAuth,
      waId: SENDER_PHONE,
      waBsuid: "IN.4285923475070628",
    });

    expect(applied).toBe(true);
    const binding =
      await WhatsAppPhoneBindingResource.fetchByUserAndWorkspaceModelIds(
        turn.workspace.id,
        turn.member.id
      );
    expect(binding?.consentState).toBe("revoked");
    expect(binding?.consentSource).toBe("transcribed_stop");
    expect(binding?.stoppedAt).not.toBeNull();
    expect(binding?.whatsappEnabled).toBe(false);
    expect(binding?.waBsuid).toBe("IN.4285923475070628");
  });

  it("answers false for an unbound number (nothing to revoke)", async () => {
    const turn = await makeTurnWorkspace();

    const applied = await revokeWhatsAppConsentForTranscribedStop({
      auth: turn.memberAuth,
      waId: "910000000000",
      waBsuid: null,
    });

    expect(applied).toBe(false);
  });
});

describe("prepareInboundWhatsAppMedia (a voice note reaches the agent only WITH its transcript)", () => {
  const MEDIA_ID = "1828607109004938";
  const MEDIA_URL =
    "https://lookaside.fbsbx.com/whatsapp_business/attachments/?mid=voice_1";
  const VOICE_NOTE_BYTES = new Uint8Array([0x4f, 0x67, 0x67, 0x53, 0x00, 0x02]);

  afterEach(() => {
    vi.unstubAllGlobals();
    fileStorageMock.reset();
    transcription.enabled = false;
  });

  /** Meta's edge for one voice note: the URL lookup, then the download. */
  function stubVoiceNoteEdge(): { requests: CapturedGraphRequest[] } {
    const requests: CapturedGraphRequest[] = [];
    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: string) => {
        requests.push({ url, body: null });
        if (String(url).endsWith(`/${MEDIA_ID}`)) {
          return Response.json({
            url: MEDIA_URL,
            mime_type: "audio/ogg; codecs=opus",
            file_size: VOICE_NOTE_BYTES.byteLength,
          });
        }
        return new Response(VOICE_NOTE_BYTES, {
          status: 200,
          headers: { "content-type": "audio/ogg" },
        });
      })
    );
    return { requests };
  }

  function voiceNoteInbound(): WhatsAppChatInbound {
    const classified = classifyInboundWhatsAppMessage(
      inboundEvent({
        eventId: "wamid.voice_1",
        wamid: "wamid.voice_1",
        type: "audio",
        text: undefined,
        media: { id: MEDIA_ID, mimeType: "audio/ogg; codecs=opus" },
      })
    );
    if (!classified) {
      throw new Error("the voice note did not classify");
    }
    return classified;
  }

  it("refuses a voice note with no transcript — a spoken STOP could not be checked, so nothing it says is acted on", async () => {
    const turn = await makeTurnWorkspace();
    // Transcription is OFF (no managed key): the pipeline stores the audio
    // and writes no processed version.
    stubVoiceNoteEdge();

    const prepared = await prepareInboundWhatsAppMedia({
      auth: turn.memberAuth,
      threadModelId: turn.threadModelId,
      inbound: voiceNoteInbound(),
    });

    expect(prepared).toEqual({
      kind: "untranscribed",
      detail: "no_transcript",
    });
  });

  it("stores a transcribed voice note and hands its transcript over for the STOP check", async () => {
    const turn = await makeTurnWorkspace();
    stubVoiceNoteEdge();
    transcription.enabled = true;
    // The storage mock discards streamed writes: stand in for the transcript
    // the upload pipeline stored as the file's processed version.
    fileStorageMock.setFileContent((path) =>
      path.endsWith("/processed") ? "Stop." : null
    );

    const prepared = await prepareInboundWhatsAppMedia({
      auth: turn.memberAuth,
      threadModelId: turn.threadModelId,
      inbound: voiceNoteInbound(),
    });

    expect(prepared).toMatchObject({ kind: "stored", transcript: "Stop." });
    if (prepared.kind !== "stored") {
      return;
    }
    expect(prepared.contentFragment.title).toBe("Voice note");
    // Transcribed once, by the upload pipeline.
    expect(vi.mocked(transcribeFile)).toHaveBeenCalledTimes(1);
  });
});
