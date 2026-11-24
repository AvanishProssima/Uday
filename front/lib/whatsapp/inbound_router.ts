import { createConversation } from "@app/lib/api/assistant/conversation";
import { destroyConversation } from "@app/lib/api/assistant/conversation/destroy";
import { Authenticator, hasFeatureFlag } from "@app/lib/auth";
import { ConversationResource } from "@app/lib/resources/conversation_resource";
import { UserResource } from "@app/lib/resources/user_resource";
import { WhatsAppChatThreadResource } from "@app/lib/resources/whatsapp_chat_thread_resource";
import { WhatsAppPhoneBindingResource } from "@app/lib/resources/whatsapp_phone_binding_resource";
import logger from "@app/logger/logger";
import { normalizeError } from "@app/types/shared/utils/error_utils";
import {
  resolveWhatsAppAgent,
  type WhatsAppAgentUsabilityLookup,
} from "./agent_resolution";
import type { WhatsAppChatInbound } from "./chat_inbound";
import {
  shouldStartNewWhatsAppConversation,
  type WhatsAppConversationThreadState,
} from "./chat_window";
import { toWaIdForm } from "./phone";
// The flag constant's home is send_ledger.ts (send_service only imports it).
import { WHATSAPP_INTEGRATION_FLAG } from "./send_ledger";
import {
  resolveSendableBindingForUser,
  type WhatsAppSkipReason,
} from "./send_service";

/**
 * Inbound routing (ticket #462): takes a classified inbound to the
 * conversation the workspace's WhatsApp Agent answers in, and hands the turn
 * to Temporal. This runs ON the ingest path, so it does cheap indexed reads
 * and writes only — the agent itself never runs here (the WA-2 review locked
 * that: the webhook keeps answering fast-200).
 *
 * Who gets an answer — in order, each refusal silent (no reply) and logged:
 * 1. the sender's number must be a Phone Binding of this workspace. An
 *    unknown number is never answered (decision #427: no probing, no cost);
 * 2. the binding must pass THE delivery targeting rule
 *    (`resolveSendableBindingForUser`: consented, unmuted, not STOP-ed, not
 *    flagged not-on-WhatsApp, still a member) — the same rule every outbound
 *    send obeys;
 * 3. the workspace flag must be on (decision #430).
 *
 * Then the conversation cache: one thread per sender
 * (`WhatsAppChatThreadResource`) pointing at the conversation, started anew
 * per `shouldStartNewWhatsAppConversation`, and the inbound moves the 24h
 * window anchor to Meta's own message timestamp.
 */

export type WhatsAppInboundSilentReason = WhatsAppSkipReason | "no_user";

export type WhatsAppInboundRouteOutcome =
  | { outcome: "silent"; reason: WhatsAppInboundSilentReason }
  | { outcome: "routed"; args: WhatsAppChatTurnArgs }
  /** The turn could not be handed to Temporal: the caller must ask for a retry. */
  | { outcome: "launch_failed"; args: WhatsAppChatTurnArgs };

/** What the chat-turn workflow needs to run one inbound (serializable). */
export interface WhatsAppChatTurnArgs {
  /** The workspace sId. */
  workspaceId: string;
  /** The sender's user sId — the turn runs as this teammate. */
  userId: string;
  /** The sender's thread; null only when no agent resolved (no conversation). */
  threadModelId: number | null;
  /** Null when no WhatsApp Agent resolved: the turn owes an honest reply. */
  agentConfigurationId: string | null;
  inbound: WhatsAppChatInbound;
}

/**
 * Starts the chat turn. Resolves true when the turn is running (or already
 * was — one workflow per inbound message), false when Temporal could not be
 * reached. Never throws.
 */
export type WhatsAppChatTurnLauncher = (
  args: WhatsAppChatTurnArgs
) => Promise<boolean>;

export interface WhatsAppInboundRouterDependencies {
  now?: () => Date;
  launchChatTurn: WhatsAppChatTurnLauncher;
  isAgentUsable?: WhatsAppAgentUsabilityLookup;
}

export async function routeInboundWhatsAppMessage({
  inbound,
  workspaceRef,
  dependencies,
}: {
  inbound: WhatsAppChatInbound;
  workspaceRef: { sId: string; id: number };
  dependencies: WhatsAppInboundRouterDependencies;
}): Promise<WhatsAppInboundRouteOutcome> {
  const silent = (
    reason: WhatsAppInboundSilentReason
  ): WhatsAppInboundRouteOutcome => {
    logger.info(
      { workspaceId: workspaceRef.sId, waId: inbound.waId, reason },
      "WhatsApp inbound not routed — silent (no reply)"
    );
    return { outcome: "silent", reason };
  };

  // 1. An unknown number is never answered.
  const binding =
    await WhatsAppPhoneBindingResource.fetchByPhoneForWorkspaceModelId(
      workspaceRef.id,
      toWaIdForm(inbound.waId)
    );
  if (binding === null) {
    return silent("no_binding");
  }

  // 2. THE targeting rule.
  const targeting = await resolveSendableBindingForUser(
    workspaceRef.id,
    binding.userId
  );
  if (targeting.isErr()) {
    return silent(targeting.error.skipReason);
  }

  const [user] = await UserResource.fetchByModelIds([binding.userId]);
  if (!user) {
    return silent("no_user");
  }
  const auth = await Authenticator.fromUserIdAndWorkspaceId(
    user.sId,
    workspaceRef.sId
  );
  if (!auth.workspace() || !auth.user() || !auth.isUser()) {
    return silent("no_membership");
  }

  // 3. The workspace flag.
  if (!(await hasFeatureFlag(auth, WHATSAPP_INTEGRATION_FLAG))) {
    return silent("feature_disabled");
  }

  // The window anchor is Meta's own message time (the classifier turned it
  // into an instant); an unreadable one is "now".
  const inboundAt =
    inbound.inboundAtISO === null
      ? (dependencies.now ?? (() => new Date()))()
      : new Date(inbound.inboundAtISO);

  const resolution = await resolveWhatsAppAgent(auth, {
    isAgentUsable: dependencies.isAgentUsable,
  });
  const agentConfigurationId =
    resolution.kind === "agent" ? resolution.agentConfigurationId : null;

  let threadModelId: number | null = null;
  if (agentConfigurationId !== null) {
    threadModelId = await upsertSenderThread({
      auth,
      bindingModelId: binding.id,
      bindingUserId: binding.userId,
      agentConfigurationId,
      inbound,
      inboundAt,
    });
  }

  const args: WhatsAppChatTurnArgs = {
    workspaceId: workspaceRef.sId,
    userId: user.sId,
    threadModelId,
    agentConfigurationId,
    inbound: { ...inbound, inboundAtISO: inboundAt.toISOString() },
  };
  if (!(await dependencies.launchChatTurn(args))) {
    logger.error(
      { workspaceId: workspaceRef.sId, wamid: inbound.wamid },
      "WhatsApp chat turn could not be started — asking the forwarder to retry"
    );
    return { outcome: "launch_failed", args };
  }
  return { outcome: "routed", args };
}

/**
 * The conversation cache: find the sender's thread, start a new conversation
 * when the continuity rule says so, and move the window anchor to this
 * inbound. Returns the thread's model id.
 */
async function upsertSenderThread({
  auth,
  bindingModelId,
  bindingUserId,
  agentConfigurationId,
  inbound,
  inboundAt,
}: {
  auth: Authenticator;
  bindingModelId: number;
  /** The binding's user — the sender the thread belongs to. */
  bindingUserId: number;
  agentConfigurationId: string;
  inbound: WhatsAppChatInbound;
  inboundAt: Date;
}): Promise<number> {
  const existing = await WhatsAppChatThreadResource.fetchByBindingModelId(
    auth,
    bindingModelId
  );

  let threadState: WhatsAppConversationThreadState | null = null;
  if (existing) {
    const [conversation] = await ConversationResource.fetchByModelIds(auth, [
      existing.conversationId,
    ]);
    threadState = {
      // A conversation the teammate deleted in the app no longer exists for
      // chat purposes, even though its row survives until it is destroyed.
      conversationExists:
        conversation !== undefined && conversation.visibility !== "deleted",
      agentConfigurationId: existing.agentConfigurationId,
      lastInboundAtMs: existing.lastInboundAt.getTime(),
    };
  }

  const startNew = shouldStartNewWhatsAppConversation({
    thread: threadState,
    inboundAtMs: inboundAt.getTime(),
    resolvedAgentConfigurationId: agentConfigurationId,
  });

  let thread = existing ?? null;
  if (startNew) {
    const conversation = await createConversation(auth, {
      title: null,
      visibility: "unlisted",
      spaceId: null,
    });
    if (thread) {
      await thread.startConversation({
        conversationModelId: conversation.id,
        agentConfigurationId,
      });
    } else {
      // A concurrent first message can win the one-thread-per-binding index:
      // makeNew then returns the winner's thread, and this inbound continues
      // that one — so the conversation created just above is referenced by
      // no thread, and is removed.
      const created = await WhatsAppChatThreadResource.makeNew(auth, {
        bindingModelId,
        userModelId: bindingUserId,
        conversationModelId: conversation.id,
        agentConfigurationId,
        lastInboundAt: inboundAt,
        lastInboundWamid: inbound.wamid,
      });
      const threadCreated =
        created.isOk() && created.value.conversationId === conversation.id;
      if (!threadCreated) {
        await removeUnreferencedConversation(auth, conversation);
      }
      if (created.isErr()) {
        throw created.error;
      }
      thread = created.value;
    }
  }
  if (thread === null) {
    throw new Error("WhatsApp chat thread could not be resolved");
  }
  await thread.recordInbound({
    lastInboundAt: inboundAt,
    lastInboundWamid: inbound.wamid,
  });
  return thread.id;
}

/**
 * Remove a conversation the router created that no thread ended up
 * referencing (the thread's creation lost a race, or failed). Best effort
 * and never thrown past the router: a leftover empty conversation is a
 * blemish, a failed inbound is a teammate left unanswered — and the
 * conversation is created again if the event is redelivered.
 */
async function removeUnreferencedConversation(
  auth: Authenticator,
  conversation: ConversationResource
): Promise<void> {
  const logContext = {
    workspaceId: auth.getNonNullableWorkspace().sId,
    conversationId: conversation.sId,
  };
  try {
    const destroyed = await destroyConversation(auth, { conversation });
    if (destroyed.isErr()) {
      logger.error(
        { ...logContext, err: destroyed.error },
        "WhatsApp chat: a conversation no thread references could not be removed"
      );
    }
  } catch (err) {
    logger.error(
      { ...logContext, err: normalizeError(err) },
      "WhatsApp chat: a conversation no thread references could not be removed"
    );
  }
}
