import { getAgentConfiguration } from "@app/lib/api/assistant/configuration/agent";
import {
  postNewContentFragment,
  postUserMessage,
} from "@app/lib/api/assistant/conversation";
import { isRetiredGlobalAgent } from "@app/lib/api/assistant/global_agents/global_agents";
import { renderConversationMessagesByModelIds } from "@app/lib/api/assistant/messages";
import type { Authenticator } from "@app/lib/auth";
import {
  replaceMentionsWithAt,
  serializeMention,
} from "@app/lib/mentions/format";
import { ConversationResource } from "@app/lib/resources/conversation_resource";
import { WhatsAppChatThreadResource } from "@app/lib/resources/whatsapp_chat_thread_resource";
import { WhatsAppSendLedgerResource } from "@app/lib/resources/whatsapp_send_ledger_resource";
import type { ContentFragmentInputWithFileIdType } from "@app/types/api/assistant";
import {
  isAgentMessageType,
  isTerminalAgentMessageStatus,
} from "@app/types/assistant/conversation";
import type { ModelId } from "@app/types/shared/model_id";
import { Err, Ok, type Result } from "@app/types/shared/result";
import { assertNever } from "@app/types/shared/utils/assert_never";
import type { WhatsAppChatInbound } from "./chat_inbound";
import { fetchInboundWhatsAppMedia } from "./chat_media";
import { storeInboundWhatsAppMedia } from "./chat_media_store";
import {
  chunkWhatsAppText,
  toWhatsAppText,
  WHATSAPP_AGENT_QUICK_REPLIES,
  whatsappMediaMessageText,
} from "./chat_text";
import { isWhatsAppWindowOpen } from "./chat_window";
import type { WhatsAppQuickReplyButton, WhatsAppSendError } from "./client";
import { applyWhatsAppStop } from "./phone_bindings";
import { sendWhatsAppReopener, type WhatsAppReopenerOutcome } from "./reopener";
import {
  type ResolvedWhatsAppSendContext,
  resolveSendableBindingForUser,
  resolveWhatsAppSendContext,
  type WhatsAppSkipReason,
} from "./send_service";
import { WHATSAPP_WORKSPACE_TIMEZONE } from "./whatsapp_time";

/**
 * One two-way chat turn (ticket #462) — the logic behind each Temporal
 * activity of `whatsappAgentChatTurnWorkflow`. Nothing here runs on the
 * ingest path; the workflow calls these in order:
 *
 *   mark read + typing  ->  fetch + store media  ->  wait for the sender's
 *   previous turn  ->  post to the agent  ->  poll until it finishes  ->
 *   deliver the answer (or the Re-opener when the window has closed).
 *
 * Every send goes through the Phase-1 send service: the targeting rule, the
 * workspace flag, the STOP and monthly-cap gates and the send ledger apply
 * exactly as for a notification. A bound teammate is never left in silence
 * while the 24h window is open — when no agent answer is coming, an honest
 * system reply says why.
 */

// ─── the send context a turn's sends share ──────────────────────────────────

type ChatSendContext = ResolvedWhatsAppSendContext & {
  binding: NonNullable<ResolvedWhatsAppSendContext["binding"]>;
};

/**
 * The context for a turn's send: THE targeting rule, then WA-1's client with
 * the REAL gates. Addressed by the sender's model id, so the activities
 * (which build their own Authenticator) ride the same rule as every send.
 * `dedupeKey` is bound into the gate, so the ledger row of an accepted send
 * carries it — that is what makes a retried delivery fire once.
 */
async function loadChatSendContext({
  auth,
  dedupeKey = null,
}: {
  auth: Authenticator;
  dedupeKey?: string | null;
}): Promise<
  Result<ChatSendContext, { skipReason: WhatsAppSkipReason; detail?: string }>
> {
  const user = auth.getNonNullableUser();
  const targeting = await resolveSendableBindingForUser(
    auth.getNonNullableWorkspace().id,
    user.id
  );
  if (targeting.isErr()) {
    return new Err(targeting.error);
  }
  const context = await resolveWhatsAppSendContext(auth, {
    userIdModelId: user.id,
    capOptions: {
      kind: "chat_reply",
      bindingIdModelId: targeting.value.id,
      dedupeKey,
    },
  });
  if (context.isErr()) {
    return new Err(context.error);
  }
  return new Ok({
    ...context.value,
    binding: context.value.binding ?? targeting.value,
  });
}

// ─── read receipt + typing indicator ────────────────────────────────────────

/**
 * Mark the inbound read and show the typing indicator (one call). Best
 * effort: an unusable state answers "unavailable" and the turn goes on — a
 * missing indicator must never cost the teammate their answer.
 */
export async function markWhatsAppInboundReadWithTyping({
  auth,
  wamid,
}: {
  auth: Authenticator;
  wamid: string;
}): Promise<"marked" | "unavailable"> {
  const context = await loadChatSendContext({ auth });
  if (context.isErr()) {
    return "unavailable";
  }
  const result = await context.value.client.markReadWithTyping({ wamid });
  return result.isOk() ? "marked" : "unavailable";
}

// ─── is the sender's previous turn still running? ───────────────────────────

/**
 * Turns are serialized per sender. The product's own in-flight state is the
 * truth: an agent message still `created`, or a compaction running, means
 * the conversation is busy. Nothing is leased, so nothing can go stale.
 */
export async function readWhatsAppConversationTurnState({
  auth,
  conversationModelId,
}: {
  auth: Authenticator;
  conversationModelId: number;
}): Promise<"idle" | "busy" | "gone"> {
  const [conversation] = await ConversationResource.fetchByModelIds(auth, [
    conversationModelId,
  ]);
  if (!conversation) {
    return "gone";
  }
  const inFlight = await conversation.getInFlightMessages(auth);
  return inFlight.runningAgentMessage || inFlight.runningCompactionMessage
    ? "busy"
    : "idle";
}

// ─── posting the inbound to the agent ───────────────────────────────────────

export type WhatsAppPostInboundOutcome =
  | {
      kind: "posted";
      /** The message rows created for the agent's answer(s). */
      messageModelIds: ModelId[];
    }
  /** The resolved agent can no longer be invoked: the honest no-agent reply. */
  | { kind: "agent_unavailable" }
  /** The 24h window is closed: no agent run — the Re-opener instead. */
  | { kind: "window_closed" }
  /** An agent was already running (a turn slipped past the busy wait). */
  | { kind: "busy" }
  /** The conversation the thread caches was destroyed. */
  | { kind: "gone" }
  | { kind: "failed"; error: string };

/**
 * Post the teammate's inbound into the conversation and start the agent:
 * the media as content fragments first, then the user message mentioning the
 * WhatsApp Agent (the trigger/wakeup precedent). The agent itself runs in
 * its own workflow — this returns as soon as it is started.
 */
export async function postInboundToWhatsAppAgent({
  auth,
  threadModelId,
  agentConfigurationId,
  inbound,
  contentFragments,
  now,
}: {
  auth: Authenticator;
  threadModelId: number;
  agentConfigurationId: string;
  inbound: WhatsAppChatInbound;
  contentFragments: ContentFragmentInputWithFileIdType[];
  now: Date;
}): Promise<WhatsAppPostInboundOutcome> {
  const thread = await WhatsAppChatThreadResource.fetchByThreadModelId(
    auth,
    threadModelId
  );
  if (!thread) {
    return { kind: "gone" };
  }
  // Free-form replies need the window. Running the agent to produce an
  // answer that cannot be delivered would only spend the workspace's credits.
  if (
    !isWhatsAppWindowOpen({
      lastInboundAtMs: thread.lastInboundAt.getTime(),
      nowMs: now.getTime(),
    })
  ) {
    return { kind: "window_closed" };
  }
  const agent = await getAgentConfiguration(auth, {
    agentId: agentConfigurationId,
    variant: "extra_light",
  });
  if (!agent || agent.status !== "active" || isRetiredGlobalAgent(agent.sId)) {
    return { kind: "agent_unavailable" };
  }
  const [conversation] = await ConversationResource.fetchByModelIds(auth, [
    thread.conversationId,
  ]);
  if (!conversation) {
    return { kind: "gone" };
  }

  for (const contentFragment of contentFragments) {
    const fragment = await postNewContentFragment(
      auth,
      conversation.toJSON(),
      contentFragment,
      null
    );
    if (fragment.isErr()) {
      return {
        kind: "failed",
        error: `content fragment: ${fragment.error.message}`,
      };
    }
  }

  const user = auth.getNonNullableUser();
  const message = await postUserMessage(auth, {
    conversationResource: conversation,
    content: `${serializeMention({ name: agent.name, sId: agent.sId })} ${whatsappInboundMessageText(inbound)}`,
    mentions: [{ configurationId: agent.sId }],
    context: {
      timezone: WHATSAPP_WORKSPACE_TIMEZONE,
      username: user.username,
      fullName: user.fullName(),
      email: user.email,
      profilePictureUrl: null,
      origin: "whatsapp",
    },
    skipToolsValidation: false,
  });
  if (message.isErr()) {
    const { type, message: text } = message.error.api_error;
    return { kind: "failed", error: `${type}: ${text}` };
  }
  const { agentMessages } = message.value;
  if (agentMessages.length === 0) {
    // Posted as a pending (steering) message: an agent loop was running.
    return { kind: "busy" };
  }
  return {
    kind: "posted",
    messageModelIds: agentMessages.map((agentMessage) => agentMessage.id),
  };
}

/** What the teammate "said", for the user message in the conversation. */
function whatsappInboundMessageText(inbound: WhatsAppChatInbound): string {
  if (inbound.kind !== "media") {
    return inbound.text ?? "";
  }
  const mediaKind = inbound.mediaKind;
  return mediaKind === null
    ? "Attachment"
    : whatsappMediaMessageText({
        kind: mediaKind,
        caption: inbound.text,
        filename: null,
      });
}

// ─── waiting for the agent ──────────────────────────────────────────────────

export type WhatsAppTurnRead =
  | { kind: "running" }
  | {
      kind: "finished";
      /** The agent's final answer (its rendered body); null if it wrote none. */
      text: string | null;
      status: "succeeded" | "stopped" | "failed";
    }
  /** The conversation or its messages were destroyed while waiting. */
  | { kind: "gone" };

/**
 * Has the agent finished? While it runs this is one cheap status read; once
 * every agent message is terminal the answer is rendered exactly as a page
 * reload renders it (`renderConversationMessagesByModelIds`), so the
 * teammate receives the same body the app shows.
 */
export async function readWhatsAppTurnOutcome({
  auth,
  conversationModelId,
  messageModelIds,
}: {
  auth: Authenticator;
  conversationModelId: number;
  messageModelIds: ModelId[];
}): Promise<WhatsAppTurnRead> {
  const statuses = await ConversationResource.listAgentMessageStatuses(auth, {
    conversationModelId,
    messageModelIds,
  });
  if (statuses.length === 0) {
    return { kind: "gone" };
  }
  if (statuses.some((entry) => !isTerminalAgentMessageStatus(entry.status))) {
    return { kind: "running" };
  }
  const [conversation] = await ConversationResource.fetchByModelIds(auth, [
    conversationModelId,
  ]);
  if (!conversation) {
    return { kind: "gone" };
  }
  const rendered = await renderConversationMessagesByModelIds(
    auth,
    conversation,
    messageModelIds
  );
  if (rendered.isErr()) {
    return { kind: "finished", text: null, status: "failed" };
  }
  const text = rendered.value
    .filter(isAgentMessageType)
    .map((agentMessage) => agentMessage.content ?? "")
    .filter((part) => part.trim().length > 0)
    .join("\n\n");
  return {
    kind: "finished",
    text: text.length > 0 ? text : null,
    status: terminalStatusOf(statuses.map((entry) => entry.status)),
  };
}

function terminalStatusOf(
  statuses: readonly string[]
): "succeeded" | "stopped" | "failed" {
  if (statuses.includes("succeeded")) {
    return "succeeded";
  }
  return statuses.includes("failed") ? "failed" : "stopped";
}

// ─── delivering the answer ──────────────────────────────────────────────────

export type WhatsAppReplyDelivery =
  | { kind: "delivered"; wamids: string[]; truncated: boolean }
  /** The window was closed: no free-form reply — a Re-opener went out instead. */
  | { kind: "reopened"; wamid: string }
  | { kind: "skipped"; reason: WhatsAppReopenerSkipLike | "no_reply" }
  | { kind: "failed"; error: string };

type WhatsAppReopenerSkipLike =
  | "too_soon"
  | "max_attempts"
  | "thread_gone"
  | WhatsAppSkipReason;

/**
 * The ledger's fire-once key for one chunk of a turn's answer. The deliver
 * activity is at-least-once (Temporal retries it after a lost worker or a
 * timeout), and a chunk Meta already accepted must not reach the teammate
 * twice — so each chunk is keyed by the inbound it answers and its rank.
 */
export function whatsappReplyChunkDedupeKey(
  inboundWamid: string,
  chunkIndex: number
): string {
  return `chat-reply-${inboundWamid}-${chunkIndex}`;
}

/** The same, for a turn's one system-authored reply. */
export function whatsappSystemReplyDedupeKey(inboundWamid: string): string {
  return `chat-system-${inboundWamid}`;
}

/**
 * Send the agent's answer as WhatsApp text. The markdown becomes WhatsApp
 * formatting and long answers are chunked under the 4,096-character limit
 * (WhatsApp has no message editing, so nothing is sent before it is final).
 * The quick-reply row rides the LAST chunk as an in-session button message;
 * that payload was not exercised by the live probe, so when Meta rejects it
 * the chunk goes out as plain text instead — an answer is never lost to a
 * button. Outside the window nothing free-form is attempted.
 *
 * Each chunk is fire-once on the send ledger (`whatsappReplyChunkDedupeKey`):
 * an activity retried mid-delivery skips what went out and sends the rest.
 */
export async function deliverWhatsAppAgentReply({
  auth,
  threadModelId,
  inboundWamid,
  text,
  now,
  quickReplies = WHATSAPP_AGENT_QUICK_REPLIES,
  pauseBetweenChunksMs = 1_000,
}: {
  auth: Authenticator;
  threadModelId: number;
  /** The wamid of the inbound being answered — the turn's key on the ledger. */
  inboundWamid: string;
  text: string;
  now: Date;
  /** Pass null to send the answer without a quick-reply row. */
  quickReplies?: readonly WhatsAppQuickReplyButton[] | null;
  /** Pacing between chunks (Meta: ~1 message / 6s per recipient, bursts allowed). */
  pauseBetweenChunksMs?: number;
}): Promise<WhatsAppReplyDelivery> {
  const workspace = auth.getNonNullableWorkspace();
  const thread = await WhatsAppChatThreadResource.fetchByThreadModelId(
    auth,
    threadModelId
  );
  if (!thread) {
    return { kind: "skipped", reason: "thread_gone" };
  }

  if (
    !isWhatsAppWindowOpen({
      lastInboundAtMs: thread.lastInboundAt.getTime(),
      nowMs: now.getTime(),
    })
  ) {
    return toReplyDelivery(
      await sendWhatsAppReopener({ auth, threadModelId, now })
    );
  }

  // An agent's mention of another agent is app syntax (`:mention[Name]{…}`);
  // a teammate on WhatsApp should read the name, not the identifier.
  const { chunks, truncated } = chunkWhatsAppText(
    toWhatsAppText(replaceMentionsWithAt(text))
  );
  if (chunks.length === 0) {
    return { kind: "skipped", reason: "no_reply" };
  }

  const wamids: string[] = [];
  for (const [index, body] of chunks.entries()) {
    const dedupeKey = whatsappReplyChunkDedupeKey(inboundWamid, index);
    const alreadySent = await WhatsAppSendLedgerResource.fetchForDedupeKey({
      workspaceModelId: workspace.id,
      dedupeKey,
    });
    if (alreadySent) {
      wamids.push(alreadySent.wamid);
      continue;
    }
    // One context per chunk: the key rides the gate, and the gate is built
    // with the client.
    const context = await loadChatSendContext({ auth, dedupeKey });
    if (context.isErr()) {
      return { kind: "skipped", reason: context.error.skipReason };
    }
    const { client, binding } = context.value;
    const isLast = index === chunks.length - 1;
    let result =
      isLast && quickReplies
        ? await sendChunkWithQuickReplies(
            client,
            binding.phone,
            body,
            quickReplies
          )
        : await client.sendTextMessage({ to: binding.phone, body });
    // A button message Meta rejected is re-sent as plain text. Any other
    // refusal stands: the gates (STOP, cap) and the window are not retried.
    if (
      result.isErr() &&
      isLast &&
      quickReplies &&
      isButtonRejection(result.error)
    ) {
      result = await client.sendTextMessage({ to: binding.phone, body });
    }
    if (result.isErr()) {
      return await sendFailureToDelivery(
        result.error,
        auth,
        threadModelId,
        now
      );
    }
    wamids.push(result.value.wamid);
    if (!isLast && pauseBetweenChunksMs > 0) {
      await new Promise((resolve) => setTimeout(resolve, pauseBetweenChunksMs));
    }
  }
  return { kind: "delivered", wamids, truncated };
}

async function sendChunkWithQuickReplies(
  client: ResolvedWhatsAppSendContext["client"],
  phone: string,
  body: string,
  quickReplies: readonly WhatsAppQuickReplyButton[]
): Promise<Result<{ wamid: string }, WhatsAppSendError>> {
  const [first, ...rest] = quickReplies;
  if (first === undefined) {
    return client.sendTextMessage({ to: phone, body });
  }
  return client.sendInteractiveButtonsMessage({
    to: phone,
    body,
    buttons: [first, ...rest],
  });
}

/** Only Meta rejecting the BUTTON message justifies a plain-text retry. */
function isButtonRejection(error: WhatsAppSendError): boolean {
  return (
    error.kind === "invalid_interactive_message" ||
    (error.kind === "graph_api_error" &&
      error.graphError.kind !== "window_expired" &&
      error.graphError.kind !== "rate_limited" &&
      error.graphError.kind !== "network_error")
  );
}

async function sendFailureToDelivery(
  error: WhatsAppSendError,
  auth: Authenticator,
  threadModelId: number,
  now: Date
): Promise<WhatsAppReplyDelivery> {
  if (isWindowExpiry(error)) {
    // The HTTP-layer rejection — the rarer path (probe finding F1). The
    // async path (a `failed` status with 131047) triggers the same
    // Re-opener from the event processor.
    return toReplyDelivery(
      await sendWhatsAppReopener({ auth, threadModelId, now })
    );
  }
  switch (error.kind) {
    case "stop_listed":
    case "feature_disabled":
      return { kind: "skipped", reason: error.kind };
    case "monthly_cap_exhausted":
      return { kind: "skipped", reason: "cap_exhausted" };
    case "graph_api_error":
      return {
        kind: "failed",
        error: `graph ${error.graphError.kind} (code ${error.graphError.code ?? "?"}, subcode ${error.graphError.subcode ?? "?"})`,
      };
    default:
      return { kind: "failed", error: describeSendError(error) };
  }
}

function toReplyDelivery(
  outcome: WhatsAppReopenerOutcome
): WhatsAppReplyDelivery {
  switch (outcome.kind) {
    case "sent":
      return { kind: "reopened", wamid: outcome.wamid };
    case "skipped":
      return { kind: "skipped", reason: outcome.reason };
    case "failed":
      return { kind: "failed", error: `re-opener: ${outcome.error}` };
    default:
      return assertNever(outcome);
  }
}

function describeSendError(error: WhatsAppSendError): string {
  switch (error.kind) {
    case "invalid_phone_number":
      return "invalid phone number on binding";
    case "template_param_mismatch":
      return `template ${error.templateName} param mismatch (${error.got} for ${error.expected})`;
    case "invalid_interactive_message":
      return `invalid interactive message (${error.reason})`;
    case "stop_listed":
    case "feature_disabled":
    case "monthly_cap_exhausted":
    case "graph_api_error":
      return error.kind;
    default:
      return assertNever(error);
  }
}

/**
 * Meta refused a free-form send because the 24h window had closed (131047),
 * at the HTTP layer. On the send-error surface this is a Graph error whose
 * KIND is `window_expired` — not a send-error kind of its own.
 */
function isWindowExpiry(error: WhatsAppSendError): boolean {
  return (
    error.kind === "graph_api_error" &&
    error.graphError.kind === "window_expired"
  );
}

// ─── system-authored honest replies ─────────────────────────────────────────

export type WhatsAppSystemReplyDelivery =
  | { kind: "sent"; wamid: string }
  | { kind: "skipped"; reason: "window_closed" | WhatsAppSkipReason }
  | { kind: "failed"; error: string };

/**
 * One honest message from the system, when no agent answer is coming: no
 * agent resolved, an unreadable message type, a still-busy conversation, an
 * agent error, or a run that outlasted the turn's wait. It is free-form
 * text, so it needs the window: the anchor is the sender's last inbound on
 * their thread or — when there is no thread (no agent resolved) — this
 * message's own time.
 *
 * Fire-once per turn on the send ledger: a turn has at most one system
 * reply, so a retried delivery answers "sent" with the wamid that went out.
 */
export async function deliverWhatsAppSystemReply({
  auth,
  threadModelId,
  inboundWamid,
  inboundAtISO,
  now,
  text,
}: {
  auth: Authenticator;
  threadModelId: number | null;
  /** The wamid of the inbound being answered — the turn's key on the ledger. */
  inboundWamid: string;
  /** The inbound's time as Meta reported it; null when Meta's timestamp was unreadable. */
  inboundAtISO: string | null;
  now: Date;
  text: string;
}): Promise<WhatsAppSystemReplyDelivery> {
  const workspace = auth.getNonNullableWorkspace();
  const dedupeKey = whatsappSystemReplyDedupeKey(inboundWamid);
  const alreadySent = await WhatsAppSendLedgerResource.fetchForDedupeKey({
    workspaceModelId: workspace.id,
    dedupeKey,
  });
  if (alreadySent) {
    return { kind: "sent", wamid: alreadySent.wamid };
  }
  const context = await loadChatSendContext({ auth, dedupeKey });
  if (context.isErr()) {
    return { kind: "skipped", reason: context.error.skipReason };
  }
  const windowAnchorMs =
    threadModelId === null
      ? inboundAnchorMs(inboundAtISO, now.getTime())
      : await lastInboundMs(auth, threadModelId, inboundAtISO, now);
  if (
    !isWhatsAppWindowOpen({
      lastInboundAtMs: windowAnchorMs,
      nowMs: now.getTime(),
    })
  ) {
    return { kind: "skipped", reason: "window_closed" };
  }
  const result = await context.value.client.sendTextMessage({
    to: context.value.binding.phone,
    body: text,
  });
  if (result.isOk()) {
    return { kind: "sent", wamid: result.value.wamid };
  }
  if (isWindowExpiry(result.error)) {
    return { kind: "skipped", reason: "window_closed" };
  }
  switch (result.error.kind) {
    case "stop_listed":
    case "feature_disabled":
      return { kind: "skipped", reason: result.error.kind };
    case "monthly_cap_exhausted":
      return { kind: "skipped", reason: "cap_exhausted" };
    case "graph_api_error":
      return { kind: "failed", error: `graph ${result.error.graphError.kind}` };
    default:
      return { kind: "failed", error: describeSendError(result.error) };
  }
}

/** The sender's last inbound on their thread; the message's own time if the thread is gone. */
async function lastInboundMs(
  auth: Authenticator,
  threadModelId: number,
  inboundAtISO: string | null,
  now: Date
): Promise<number> {
  const thread = await WhatsAppChatThreadResource.fetchByThreadModelId(
    auth,
    threadModelId
  );
  return thread
    ? thread.lastInboundAt.getTime()
    : inboundAnchorMs(inboundAtISO, now.getTime());
}

/** This message's own time; `fallbackMs` when Meta's timestamp is unusable. */
function inboundAnchorMs(
  inboundAtISO: string | null,
  fallbackMs: number
): number {
  if (inboundAtISO === null) {
    return fallbackMs;
  }
  const parsedMs = Date.parse(inboundAtISO);
  return Number.isNaN(parsedMs) ? fallbackMs : parsedMs;
}

// ─── inbound media ──────────────────────────────────────────────────────────

export type WhatsAppInboundMediaPreparation =
  | {
      kind: "stored";
      contentFragment: ContentFragmentInputWithFileIdType;
      /** A voice note's transcript (null otherwise, or when unavailable). */
      transcript: string | null;
    }
  /**
   * A voice note that could not be transcribed — so nothing it says can be
   * checked for a STOP, and nothing it says is acted on: the turn refuses it
   * instead of forwarding audio the agent cannot read.
   */
  | { kind: "untranscribed"; detail: string }
  /** Two-way chat cannot open this type, or it is over the size cap. */
  | { kind: "unsupported"; detail: string }
  | { kind: "gone" }
  /** The download or the storage failed. */
  | { kind: "failed"; error: string };

/**
 * Fetch one inbound media object and store it as a conversation file —
 * immediately, because the download URL lives five minutes. Returns what
 * the turn attaches to the conversation, and a voice note's transcript for
 * the consent boundary.
 *
 * A voice note goes to the agent only WITH its transcript. Transcription is
 * the upload pipeline's, and it is skipped by design for BYOK workspaces,
 * for workspaces that turned it off, and on deployments without a managed
 * transcription key — there the pipeline stores the audio and no processed
 * version. Such a note is `untranscribed`: a spoken STOP could not be
 * evaluated, so the teammate is asked to type rather than answered.
 */
export async function prepareInboundWhatsAppMedia({
  auth,
  threadModelId,
  inbound,
}: {
  auth: Authenticator;
  threadModelId: number;
  inbound: WhatsAppChatInbound;
}): Promise<WhatsAppInboundMediaPreparation> {
  if (inbound.kind !== "media" || !inbound.media || !inbound.mediaKind) {
    return { kind: "failed", error: "inbound carries no media reference" };
  }
  const isVoiceNote = inbound.mediaKind === "voice_note";
  const thread = await WhatsAppChatThreadResource.fetchByThreadModelId(
    auth,
    threadModelId
  );
  if (!thread) {
    return { kind: "gone" };
  }
  const [conversation] = await ConversationResource.fetchByModelIds(auth, [
    thread.conversationId,
  ]);
  if (!conversation) {
    return { kind: "gone" };
  }
  const context = await loadChatSendContext({ auth });
  if (context.isErr()) {
    return {
      kind: "failed",
      error: `send context: ${context.error.skipReason}`,
    };
  }

  const fetched = await fetchInboundWhatsAppMedia({
    client: context.value.client,
    media: inbound.media,
    mediaKind: inbound.mediaKind,
  });
  switch (fetched.kind) {
    case "unsupported":
      return { kind: "unsupported", detail: fetched.detail };
    case "failed":
      return {
        kind: "failed",
        error: `media fetch: ${fetched.error.kind} (code ${fetched.error.code ?? "?"})`,
      };
    case "fetched": {
      const stored = await storeInboundWhatsAppMedia({
        auth,
        conversation,
        fetched,
        mediaKind: inbound.mediaKind,
      });
      if (stored.isErr()) {
        // A voice note's storage runs its transcription: a failure there is
        // the note not being transcribed, which is what the teammate is told.
        return isVoiceNote
          ? {
              kind: "untranscribed",
              detail: `media store: ${stored.error.message}`,
            }
          : { kind: "failed", error: `media store: ${stored.error.message}` };
      }
      if (isVoiceNote && stored.value.transcript === null) {
        return { kind: "untranscribed", detail: "no_transcript" };
      }
      return { kind: "stored", ...stored.value };
    }
    default:
      return assertNever(fetched);
  }
}

/**
 * A voice note whose transcript is a standalone STOP revokes consent through
 * the channel-agnostic consent seam (probe finding F5 / spec amendment 4) —
 * exactly as a typed STOP does. Resolves false for an unbound number.
 */
export async function revokeWhatsAppConsentForTranscribedStop({
  auth,
  waId,
  waBsuid,
}: {
  auth: Authenticator;
  waId: string;
  waBsuid: string | null;
}): Promise<boolean> {
  const workspace = auth.getNonNullableWorkspace();
  return applyWhatsAppStop({
    workspace: { sId: workspace.sId, id: workspace.id },
    waId,
    source: "transcribed_stop",
    waBsuid: waBsuid === null ? undefined : waBsuid,
  });
}
