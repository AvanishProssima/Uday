import { getAgentConfiguration } from "@app/lib/api/assistant/configuration/agent";
import type { Authenticator } from "@app/lib/auth";
import { WhatsAppChatThreadResource } from "@app/lib/resources/whatsapp_chat_thread_resource";
import { assertNever } from "@app/types/shared/utils/assert_never";
import {
  decideWhatsAppReopener,
  type WhatsAppReopenerDecision,
} from "./chat_window";
import {
  sendWhatsAppTemplateToUserNow,
  WHATSAPP_TEMPLATE_LANGUAGE_DEFAULT,
  type WhatsAppSkipReason,
} from "./send_service";
import { whatsappReopenerAgentParam } from "./templates";

/**
 * The Re-opener (ticket #462; CONTEXT.md "Re-opener", decision #429): the
 * utility template that tells a teammate an answer is waiting after the
 * 24-hour free-form window closed on their silence.
 *
 * Capped per sender, atomically: at most one per 24 hours, and the chat
 * stays quiet after a fixed number of attempts until the teammate replies
 * (every new inbound resets the streak). The claim comes BEFORE the send
 * (`WhatsAppChatThreadResource.claimReopener` is one conditional UPDATE), so
 * two triggers for one sender — the HTTP-layer `window_expired` and the
 * async 131047 status can both fire — cannot both get through. A claimed
 * attempt whose send then fails is not refunded: the caps hold
 * unconditionally, at the cost of a rarely burned attempt.
 *
 * The send itself rides the Phase-1 immediate path: the workspace flag, the
 * delivery targeting rule, the STOP and monthly-cap gates and the send
 * ledger all apply exactly as for any other template.
 */

export const WHATSAPP_REOPENER_TEMPLATE = "chat_reopener" as const;

export type WhatsAppReopenerSkipReason =
  | "too_soon"
  | "max_attempts"
  /** The sender's thread no longer exists (its conversation was destroyed). */
  | "thread_gone"
  | WhatsAppSkipReason;

export type WhatsAppReopenerOutcome =
  | { kind: "sent"; wamid: string; attempt: number }
  | { kind: "skipped"; reason: WhatsAppReopenerSkipReason; detail?: string }
  | { kind: "failed"; error: string; retryable: boolean };

export async function sendWhatsAppReopener({
  auth,
  threadModelId,
  now,
}: {
  auth: Authenticator;
  threadModelId: number;
  now: Date;
}): Promise<WhatsAppReopenerOutcome> {
  const thread = await WhatsAppChatThreadResource.fetchByThreadModelId(
    auth,
    threadModelId
  );
  if (!thread) {
    return { kind: "skipped", reason: "thread_gone" };
  }

  const claimed = await WhatsAppChatThreadResource.claimReopener(auth, {
    threadModelId,
    now,
  });
  if (!claimed) {
    const decision: WhatsAppReopenerDecision = decideWhatsAppReopener({
      reopenerCount: thread.reopenerCount,
      lastReopenerAtMs: thread.lastReopenerAt?.getTime() ?? null,
      nowMs: now.getTime(),
    });
    if (decision.send) {
      // The caps allow it, yet the claim failed: a concurrent trigger won.
      return {
        kind: "skipped",
        reason: "too_soon",
        detail: "claimed_concurrently",
      };
    }
    return { kind: "skipped", reason: decision.reason };
  }
  const attempt = thread.reopenerCount + 1;

  // The template names the agent that replied. A since-deleted agent must
  // not block the re-opener: the copy completes the sentence either way.
  const agent = await getAgentConfiguration(auth, {
    agentId: thread.agentConfigurationId,
    variant: "extra_light",
  });

  const outcome = await sendWhatsAppTemplateToUserNow({
    auth,
    userIdModelId: thread.userId,
    kind: "chat_reopener",
    templateName: WHATSAPP_REOPENER_TEMPLATE,
    language: WHATSAPP_TEMPLATE_LANGUAGE_DEFAULT,
    bodyParams: [whatsappReopenerAgentParam(agent?.name ?? "")],
    // The ledger's second layer: a redelivered trigger cannot send twice.
    dedupeKey: `chat-reopener-${thread.id}-${attempt}`,
  });

  switch (outcome.outcome) {
    case "sent":
      return { kind: "sent", wamid: outcome.wamid, attempt };
    case "skipped":
      return {
        kind: "skipped",
        reason: outcome.reason,
        detail: outcome.detail,
      };
    case "failed":
      return {
        kind: "failed",
        error: outcome.error,
        retryable: outcome.retryable,
      };
    default:
      return assertNever(outcome);
  }
}
