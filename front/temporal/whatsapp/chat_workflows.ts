import {
  isStopWhatsAppTranscript,
  WHATSAPP_AGENT_CHAT_REPLIES,
  whatsappUnsupportedMediaNotice,
  whatsappUnsupportedTypeNotice,
} from "@app/lib/whatsapp/chat_text";
import type { WhatsAppTurnRead } from "@app/lib/whatsapp/chat_turn";
import {
  WHATSAPP_BUSY_MAX_WAIT_MS,
  WHATSAPP_BUSY_POLL_INTERVAL_MS,
  WHATSAPP_TURN_MAX_WAIT_MS,
  WHATSAPP_TURN_POLL_INTERVAL_MS,
  WHATSAPP_TYPING_INDICATOR_REISSUE_MS,
} from "@app/lib/whatsapp/chat_window";
import type { WhatsAppChatTurnArgs } from "@app/lib/whatsapp/inbound_router";
import type * as activities from "@app/temporal/whatsapp/chat_activities";
import type { WhatsAppTurnPlan } from "@app/temporal/whatsapp/chat_activities";
import type { ContentFragmentInputWithFileIdType } from "@app/types/api/assistant";
import type { ModelId } from "@app/types/shared/model_id";
import { assertNever } from "@app/types/shared/utils/assert_never";
import {
  CancellationScope,
  isCancellation,
  proxyActivities,
  sleep,
} from "@temporalio/workflow";

/**
 * One two-way chat turn (ticket #462): a teammate's inbound message becomes
 * an agent answer on WhatsApp. The workflow is orchestration only — every
 * step is an activity over `lib/whatsapp/chat_turn.ts`.
 *
 *   read receipt + typing (in the background)  ->  media (fetched at once:
 *   its URL lives 5 min)  ->  wait for the sender's previous turn  ->  post
 *   to the agent  ->  poll until it finishes  ->  deliver.
 *
 * The typing indicator is BEST EFFORT and off the turn's critical path: it
 * is re-issued every ~25 seconds while the turn works (it expires after
 * that, or when the reply lands), its failure stops the re-issue loop and
 * never the turn, and its timer is cancelled before the reply is delivered
 * rather than left to run — so a finished answer never waits behind a
 * sleeping indicator.
 *
 * One workflow per inbound message (its id is the Meta wamid): a redelivered
 * webhook finds the turn already RUNNING and starts nothing. (A turn that
 * already finished is protected by the forwarder's own event dedupe, not by
 * the id policy — Temporal's only rejects a duplicate while one is open.)
 */

const {
  markWhatsAppInboundReadActivity,
  storeWhatsAppInboundMediaActivity,
  revokeWhatsAppConsentForTranscribedStopActivity,
  readWhatsAppConversationTurnStateActivity,
  postWhatsAppInboundActivity,
  readWhatsAppTurnOutcomeActivity,
  deliverWhatsAppTurnActivity,
  sendWhatsAppReopenerActivity,
} = proxyActivities<typeof activities>({
  startToCloseTimeout: "5 minutes",
  retry: {
    nonRetryableErrorTypes: ["WhatsAppChatTurnNonRetryableError"],
  },
});

export async function whatsappAgentChatTurnWorkflow(
  args: WhatsAppChatTurnArgs
): Promise<void> {
  // The read receipt and the typing indicator run beside the turn, never in
  // front of it: the first goes out at once, then they are re-issued while
  // the turn works. The scope is cancelled when the turn is decided.
  const typingScope = new CancellationScope({ cancellable: true });
  // Settled the moment it exists: a scope cancelled by a FAILING turn leaves
  // nobody to await its promise, and an unhandled rejection inside a
  // workflow fails the run. Only our own cancellation is ever swallowed.
  const typing = typingScope
    .run(async () => {
      for (;;) {
        await markReadBestEffort(args);
        await sleep(WHATSAPP_TYPING_INDICATOR_REISSUE_MS);
      }
    })
    .then(
      () => undefined,
      (err: unknown) => {
        if (isCancellation(err)) {
          return undefined;
        }
        throw err;
      }
    );

  let plan: WhatsAppTurnPlan;
  try {
    plan = await decideTurn(args);
  } finally {
    typingScope.cancel();
  }
  // The indicator is off — and its pending timer gone — before anything is
  // delivered, so a finished answer never waits behind a sleeping indicator.
  await typing;

  await deliverWhatsAppTurnActivity({
    workspaceId: args.workspaceId,
    userId: args.userId,
    threadModelId: args.threadModelId,
    inboundWamid: args.inbound.wamid,
    inboundAtISO: args.inbound.inboundAtISO,
    plan,
  });
}

/**
 * Issue the read receipt + typing indicator, best effort. Its failure is
 * swallowed: the indicator is cosmetic, and a turn must never be lost to it.
 * A failure the whole turn shares — the sender is gone — is not hidden by
 * this: the next activity surfaces it.
 */
async function markReadBestEffort(args: WhatsAppChatTurnArgs): Promise<void> {
  try {
    await markWhatsAppInboundReadActivity(args);
  } catch (err) {
    if (isCancellation(err)) {
      throw err;
    }
  }
}

const NO_REPLY: WhatsAppTurnPlan = { action: "none" };

const systemReply = (text: string): WhatsAppTurnPlan => ({
  action: "system_reply",
  text,
});

/** Work out how this turn ends; every outcome is one a teammate is told about. */
async function decideTurn(
  args: WhatsAppChatTurnArgs
): Promise<WhatsAppTurnPlan> {
  const { inbound } = args;

  // 1. Media — fetched and stored immediately, inside the URL's lifetime.
  let contentFragment: ContentFragmentInputWithFileIdType | null = null;
  if (inbound.kind === "media") {
    const media = await storeWhatsAppInboundMediaActivity(args);
    switch (media.kind) {
      case "none":
      case "gone":
        // Nothing to attach; the turn goes on (it may still owe a reply).
        break;
      case "failed":
        return systemReply(WHATSAPP_AGENT_CHAT_REPLIES.mediaUnavailable);
      case "untranscribed":
        // A voice note with no transcript: nothing it says can be checked
        // for a STOP, so nothing it says is acted on.
        return systemReply(WHATSAPP_AGENT_CHAT_REPLIES.voiceNoteUntranscribed);
      case "unsupported":
        return systemReply(whatsappUnsupportedMediaNotice(media.detail));
      case "stored": {
        // A spoken STOP is a STOP (probe finding F5): consent is revoked
        // through the same seam as a typed one, and nothing is answered. A
        // voice note reaches this case only WITH its transcript.
        if (isStopWhatsAppTranscript(media.transcript ?? "")) {
          await revokeWhatsAppConsentForTranscribedStopActivity({
            workspaceId: args.workspaceId,
            userId: args.userId,
            waId: inbound.waId,
            waBsuid: inbound.waBsuid,
          });
          return NO_REPLY;
        }
        contentFragment = media.contentFragment;
        break;
      }
      default:
        assertNever(media);
    }
  }

  // 2. No WhatsApp Agent resolved: say so — never silence in the window.
  if (args.agentConfigurationId === null || args.threadModelId === null) {
    return systemReply(WHATSAPP_AGENT_CHAT_REPLIES.noAgent);
  }

  // 3. A message two-way chat cannot act on: a type it cannot read, or a
  //    voice note / photo / document whose event carried no media reference.
  if (inbound.kind === "unsupported") {
    return systemReply(
      inbound.unsupportedType === null
        ? WHATSAPP_AGENT_CHAT_REPLIES.mediaUnavailable
        : whatsappUnsupportedTypeNotice(inbound.unsupportedType)
    );
  }

  // From here the turn has a thread and an agent.
  const turn: TurnActivityArgs = {
    workspaceId: args.workspaceId,
    userId: args.userId,
    threadModelId: args.threadModelId,
  };

  // 4. One turn at a time per sender.
  const idle = await waitForSenderIdle(turn);
  if (idle === "gone") {
    return NO_REPLY;
  }
  if (idle === "busy") {
    return systemReply(WHATSAPP_AGENT_CHAT_REPLIES.conversationBusy);
  }

  // 5. Post the inbound and start the agent.
  const posted = await postWhatsAppInboundActivity({ args, contentFragment });
  switch (posted.kind) {
    case "window_closed":
      return { action: "reopener", threadModelId: turn.threadModelId };
    case "agent_unavailable":
      return systemReply(WHATSAPP_AGENT_CHAT_REPLIES.noAgent);
    case "busy":
      return systemReply(WHATSAPP_AGENT_CHAT_REPLIES.conversationBusy);
    case "gone":
      return NO_REPLY;
    case "failed":
      return systemReply(WHATSAPP_AGENT_CHAT_REPLIES.postFailed);
    case "posted":
      break;
    default:
      assertNever(posted);
  }

  // 6. Wait for the answer.
  const outcome = await waitForAgent(turn, posted.messageModelIds);
  switch (outcome.kind) {
    case "gone":
      return NO_REPLY;
    case "timed_out":
      return systemReply(WHATSAPP_AGENT_CHAT_REPLIES.stillWorking);
    case "finished": {
      if (outcome.text !== null) {
        return { action: "agent_reply", text: outcome.text };
      }
      switch (outcome.status) {
        case "succeeded":
          return systemReply(WHATSAPP_AGENT_CHAT_REPLIES.agentNoReply);
        case "stopped":
          return systemReply(WHATSAPP_AGENT_CHAT_REPLIES.agentStopped);
        case "failed":
          return systemReply(WHATSAPP_AGENT_CHAT_REPLIES.agentError);
        default:
          return assertNever(outcome.status);
      }
    }
    default:
      return assertNever(outcome);
  }
}

type TurnActivityArgs = Pick<WhatsAppChatTurnArgs, "workspaceId" | "userId"> & {
  threadModelId: number;
};

/**
 * Wait until no agent turn is running in the sender's conversation, polling
 * the product's own in-flight state. Gives up with "busy" after the busy
 * wait, so a stuck run (an action awaiting approval in the app) cannot
 * hold later messages hostage indefinitely.
 */
async function waitForSenderIdle(
  args: TurnActivityArgs
): Promise<"idle" | "busy" | "gone"> {
  const deadlineMs = Date.now() + WHATSAPP_BUSY_MAX_WAIT_MS;
  for (;;) {
    const state = await readWhatsAppConversationTurnStateActivity({
      workspaceId: args.workspaceId,
      userId: args.userId,
      threadModelId: args.threadModelId,
    });
    if (state !== "busy") {
      return state;
    }
    if (Date.now() >= deadlineMs) {
      return "busy";
    }
    await sleep(WHATSAPP_BUSY_POLL_INTERVAL_MS);
  }
}

/** What waiting yields: a terminal read (never "running"), or the wait running out. */
type AgentOutcome =
  | Exclude<WhatsAppTurnRead, { kind: "running" }>
  | {
      kind: "timed_out";
    };

/** Poll the agent message until it is terminal, or the turn's wait runs out. */
async function waitForAgent(
  args: TurnActivityArgs,
  messageModelIds: ModelId[]
): Promise<AgentOutcome> {
  const deadlineMs = Date.now() + WHATSAPP_TURN_MAX_WAIT_MS;
  for (;;) {
    const outcome = await readWhatsAppTurnOutcomeActivity({
      ...args,
      messageModelIds,
    });
    if (outcome.kind !== "running") {
      return outcome;
    }
    if (Date.now() >= deadlineMs) {
      return { kind: "timed_out" };
    }
    await sleep(WHATSAPP_TURN_POLL_INTERVAL_MS);
  }
}

/**
 * The Re-opener for a chat reply that failed asynchronously with 131047
 * (probe finding F1: Meta ACCEPTS an out-of-window free-form send and
 * reports the expiry later, as a `failed` status). The event processor
 * starts this; the send is a Graph call, so it never runs on the ingest
 * path. The caps (one per 24h, stop after N) are enforced atomically by the
 * activity — two triggers for one sender cannot both get through.
 *
 * Workflow id = the status event's id, duplicates rejected: a redelivered
 * status webhook never fires a second Re-opener.
 */
export async function whatsappReopenerWorkflow({
  workspaceId,
  userId,
  threadModelId,
}: WhatsAppReopenerArgs): Promise<void> {
  await sendWhatsAppReopenerActivity({ workspaceId, userId, threadModelId });
}

export interface WhatsAppReopenerArgs {
  workspaceId: string;
  userId: string;
  threadModelId: number;
}
