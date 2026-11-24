import { Authenticator } from "@app/lib/auth";
import { WhatsAppChatThreadResource } from "@app/lib/resources/whatsapp_chat_thread_resource";
import {
  deliverWhatsAppAgentReply,
  deliverWhatsAppSystemReply,
  markWhatsAppInboundReadWithTyping,
  postInboundToWhatsAppAgent,
  prepareInboundWhatsAppMedia,
  readWhatsAppConversationTurnState,
  readWhatsAppTurnOutcome,
  revokeWhatsAppConsentForTranscribedStop,
  type WhatsAppInboundMediaPreparation,
  type WhatsAppPostInboundOutcome,
  type WhatsAppReplyDelivery,
  type WhatsAppSystemReplyDelivery,
  type WhatsAppTurnRead,
} from "@app/lib/whatsapp/chat_turn";
import type { WhatsAppChatTurnArgs } from "@app/lib/whatsapp/inbound_router";
import {
  sendWhatsAppReopener,
  type WhatsAppReopenerOutcome,
} from "@app/lib/whatsapp/reopener";
import logger from "@app/logger/logger";
import type { ContentFragmentInputWithFileIdType } from "@app/types/api/assistant";
import type { ModelId } from "@app/types/shared/model_id";
import { assertNever } from "@app/types/shared/utils/assert_never";

/**
 * The two-way chat turn's activities (ticket #462) — thin wrappers over the
 * lib logic (`lib/whatsapp/chat_turn.ts`), so the workflow stays
 * orchestration-only and the logic stays unit-testable.
 *
 * Failure posture: an outcome the teammate must be TOLD about (a refused
 * send, an unusable agent, an unreadable attachment) is RETURNED, never
 * thrown — the workflow answers with an honest reply. Only an infrastructure
 * failure throws, and Temporal then retries the activity.
 *
 * What a retry can repeat. Activities are at-least-once: a worker lost
 * between a side effect and the activity's return re-runs it. The two
 * DELIVERIES are fire-once — every message they send is keyed on the send
 * ledger by the inbound it answers, and a key Meta already accepted is not
 * sent again (`deliverWhatsAppAgentReply`, `deliverWhatsAppSystemReply`).
 * POSTING the inbound is not: a retry after a lost worker can post the
 * teammate's message twice and start a second agent run. That window is the
 * ~second the post takes, and the cost is a duplicated run, never a lost
 * message; it is a known limit of this ticket.
 */

/** The turn cannot proceed for a reason a retry will not fix. */
export class WhatsAppChatTurnNonRetryableError extends Error {}

/** Pacing between an answer's chunks (Meta: ~1 message / 6s per recipient). */
export const WHATSAPP_CHUNK_PACING_MS = 1_000;

/** The sender's Authenticator; the turn ends if they are gone. */
async function makeChatTurnAuth({
  workspaceId,
  userId,
}: {
  workspaceId: string;
  userId: string;
}): Promise<Authenticator> {
  const auth = await Authenticator.fromUserIdAndWorkspaceId(
    userId,
    workspaceId
  );
  if (!auth.workspace() || !auth.user() || !auth.isUser()) {
    throw new WhatsAppChatTurnNonRetryableError(
      "The sender is no longer a user of this workspace."
    );
  }
  return auth;
}

/** The conversation the sender's thread caches; null when the thread is gone. */
async function readThreadConversationModelId(
  auth: Authenticator,
  threadModelId: number
): Promise<number | null> {
  const thread = await WhatsAppChatThreadResource.fetchByThreadModelId(
    auth,
    threadModelId
  );
  return thread ? thread.conversationId : null;
}

/** Mark the inbound read and show the typing indicator. */
export async function markWhatsAppInboundReadActivity(
  args: WhatsAppChatTurnArgs
): Promise<"marked" | "unavailable"> {
  const auth = await makeChatTurnAuth(args);
  const marked = await markWhatsAppInboundReadWithTyping({
    auth,
    wamid: args.inbound.wamid,
  });
  if (marked === "unavailable") {
    logger.info(
      { workspaceId: args.workspaceId, wamid: args.inbound.wamid },
      "WhatsApp typing indicator could not be issued (the turn goes on)"
    );
  }
  return marked;
}

/** What the media step produced: the stored file to attach, or why not. */
export type WhatsAppInboundMediaStep =
  | WhatsAppInboundMediaPreparation
  /** The inbound carries no media, or there is no conversation to attach to. */
  | { kind: "none" };

/**
 * Fetch and store the inbound media inside its URL's lifetime. A failure is
 * returned (the teammate is told), never thrown.
 */
export async function storeWhatsAppInboundMediaActivity(
  args: WhatsAppChatTurnArgs
): Promise<WhatsAppInboundMediaStep> {
  if (args.inbound.kind !== "media") {
    return { kind: "none" };
  }
  if (args.threadModelId === null) {
    return { kind: "none" };
  }
  const auth = await makeChatTurnAuth(args);
  const prepared = await prepareInboundWhatsAppMedia({
    auth,
    threadModelId: args.threadModelId,
    inbound: args.inbound,
  });
  if (prepared.kind === "failed") {
    logger.error(
      {
        workspaceId: args.workspaceId,
        wamid: args.inbound.wamid,
        error: prepared.error,
      },
      "WhatsApp inbound media could not be prepared"
    );
  }
  if (prepared.kind === "untranscribed") {
    // The teammate is told to type instead. Worth a trace: on this
    // deployment or workspace, a spoken STOP cannot be honored.
    logger.warn(
      {
        workspaceId: args.workspaceId,
        wamid: args.inbound.wamid,
        detail: prepared.detail,
      },
      "WhatsApp voice note has no transcript — refused, not answered"
    );
  }
  return prepared;
}

/** A voice note that says STOP: revoke consent (probe finding F5). */
export async function revokeWhatsAppConsentForTranscribedStopActivity({
  workspaceId,
  userId,
  waId,
  waBsuid,
}: {
  workspaceId: string;
  userId: string;
  waId: string;
  waBsuid: string | null;
}): Promise<boolean> {
  const auth = await makeChatTurnAuth({ workspaceId, userId });
  return revokeWhatsAppConsentForTranscribedStop({ auth, waId, waBsuid });
}

/** Is the sender's previous turn still running in this conversation? */
export async function readWhatsAppConversationTurnStateActivity({
  workspaceId,
  userId,
  threadModelId,
}: {
  workspaceId: string;
  userId: string;
  threadModelId: number;
}): Promise<"idle" | "busy" | "gone"> {
  const auth = await makeChatTurnAuth({ workspaceId, userId });
  const conversationModelId = await readThreadConversationModelId(
    auth,
    threadModelId
  );
  if (conversationModelId === null) {
    return "gone";
  }
  return readWhatsAppConversationTurnState({
    auth,
    conversationModelId,
  });
}

/** Post the inbound to the conversation and start the WhatsApp Agent. */
export async function postWhatsAppInboundActivity({
  args,
  contentFragment,
}: {
  args: WhatsAppChatTurnArgs;
  contentFragment: ContentFragmentInputWithFileIdType | null;
}): Promise<WhatsAppPostInboundOutcome> {
  if (args.threadModelId === null || args.agentConfigurationId === null) {
    return { kind: "gone" };
  }
  const auth = await makeChatTurnAuth(args);
  return postInboundToWhatsAppAgent({
    auth,
    threadModelId: args.threadModelId,
    agentConfigurationId: args.agentConfigurationId,
    inbound: args.inbound,
    contentFragments: contentFragment ? [contentFragment] : [],
    now: new Date(),
  });
}

/** Has the agent finished answering? */
export async function readWhatsAppTurnOutcomeActivity({
  workspaceId,
  userId,
  threadModelId,
  messageModelIds,
}: {
  workspaceId: string;
  userId: string;
  threadModelId: number;
  messageModelIds: ModelId[];
}): Promise<WhatsAppTurnRead> {
  const auth = await makeChatTurnAuth({ workspaceId, userId });
  const conversationModelId = await readThreadConversationModelId(
    auth,
    threadModelId
  );
  if (conversationModelId === null) {
    return { kind: "gone" };
  }
  return readWhatsAppTurnOutcome({
    auth,
    conversationModelId,
    messageModelIds,
  });
}

/** How the turn ends — decided by the workflow, delivered by ONE activity. */
export type WhatsAppTurnPlan =
  | { action: "none" }
  /** An honest system message (no agent answer is coming). */
  | { action: "system_reply"; text: string }
  /** The agent's final answer. */
  | { action: "agent_reply"; text: string }
  /** The 24h window is closed: the Re-opener template instead. */
  | { action: "reopener"; threadModelId: number };

export type WhatsAppTurnDelivery =
  | { kind: "none" }
  | { kind: "system_reply"; delivery: WhatsAppSystemReplyDelivery }
  | { kind: "agent_reply"; delivery: WhatsAppReplyDelivery }
  | { kind: "reopener"; outcome: WhatsAppReopenerOutcome };

/**
 * Deliver the turn's outcome. The workflow calls this AFTER the typing
 * indicator has stopped, so an indicator is never re-issued behind the
 * reply. Every message is fire-once for the inbound (`inboundWamid`). The
 * result is logged in full and returned — every refusal and failure is
 * recorded, never silent.
 */
export async function deliverWhatsAppTurnActivity({
  workspaceId,
  userId,
  threadModelId,
  inboundWamid,
  inboundAtISO,
  plan,
}: {
  workspaceId: string;
  userId: string;
  threadModelId: number | null;
  /** The wamid of the inbound the turn answers — the ledger's key. */
  inboundWamid: string;
  inboundAtISO: string | null;
  plan: WhatsAppTurnPlan;
}): Promise<WhatsAppTurnDelivery> {
  switch (plan.action) {
    case "none":
      return { kind: "none" };
    case "system_reply": {
      const auth = await makeChatTurnAuth({ workspaceId, userId });
      const delivery = await deliverWhatsAppSystemReply({
        auth,
        threadModelId,
        inboundWamid,
        inboundAtISO,
        now: new Date(),
        text: plan.text,
      });
      logger.info({ workspaceId, delivery }, "WhatsApp system reply delivery");
      return { kind: "system_reply", delivery };
    }
    case "agent_reply": {
      const auth = await makeChatTurnAuth({ workspaceId, userId });
      if (threadModelId === null) {
        return {
          kind: "agent_reply",
          delivery: { kind: "skipped", reason: "thread_gone" },
        };
      }
      const delivery = await deliverWhatsAppAgentReply({
        auth,
        threadModelId,
        inboundWamid,
        text: plan.text,
        now: new Date(),
        pauseBetweenChunksMs: WHATSAPP_CHUNK_PACING_MS,
      });
      logger.info({ workspaceId, delivery }, "WhatsApp agent reply delivery");
      return { kind: "agent_reply", delivery };
    }
    case "reopener": {
      const auth = await makeChatTurnAuth({ workspaceId, userId });
      const outcome = await sendWhatsAppReopener({
        auth,
        threadModelId: plan.threadModelId,
        now: new Date(),
      });
      logger.info({ workspaceId, outcome }, "WhatsApp re-opener outcome");
      return { kind: "reopener", outcome };
    }
    default:
      return assertNever(plan);
  }
}

/**
 * Send a Re-opener for a sender — started by the event processor when a chat
 * reply failed asynchronously with 131047 (probe finding F1). The caps are
 * the activity's: whichever of two concurrent triggers claims first sends;
 * the other is skipped and that skip is logged like every other.
 */
export async function sendWhatsAppReopenerActivity({
  workspaceId,
  userId,
  threadModelId,
}: {
  workspaceId: string;
  userId: string;
  threadModelId: number;
}): Promise<WhatsAppReopenerOutcome> {
  const auth = await makeChatTurnAuth({ workspaceId, userId });
  const outcome = await sendWhatsAppReopener({
    auth,
    threadModelId,
    now: new Date(),
  });
  logger.info(
    { workspaceId, outcome },
    "WhatsApp re-opener outcome (status path)"
  );
  return outcome;
}
