/**
 * The two-way chat's time rules as PURE predicates (ticket #462; decision
 * #429). Everything here is DB-free and clock-free: callers pass the instants
 * in (the inbound's Meta timestamp, the workflow's now), so the rules are
 * testable without a wall clock and a delayed event cannot lie about when a
 * message arrived.
 *
 * - The 24h free-form window: free-form replies are allowed within 24 hours
 *   of the teammate's last inbound; each inbound resets it.
 * - The Re-opener caps (CONTEXT.md "Re-opener"): at most one per 24 hours per
 *   sender, stopping after a fixed number of attempts. A new inbound resets
 *   the attempt count — the teammate is back.
 * - The conversation-continuity rule: when a sender starts a NEW conversation.
 */

export const HOUR_MS = 60 * 60 * 1000;
const MINUTE_MS = 60 * 1000;

/** The customer-service window Meta measures from the last inbound. */
export const WHATSAPP_FREE_FORM_WINDOW_MS = 24 * HOUR_MS;

/**
 * The typing indicator ends ~25 seconds after it is issued (or when the
 * reply lands), so a long agent run reissues it on this cadence.
 */
export const WHATSAPP_TYPING_INDICATOR_REISSUE_MS = 25 * 1000;

/** N: after this many Re-openers the chat stays quiet until the sender replies. */
export const WHATSAPP_REOPENER_MAX_ATTEMPTS = 2;

/** At most one Re-opener per sender in this interval. */
export const WHATSAPP_REOPENER_MIN_INTERVAL_MS = 24 * HOUR_MS;

/**
 * A sender's cached conversation is continued while it stays active; once the
 * sender has been silent longer than this, the next message starts a NEW
 * conversation. Long enough that a Re-opener round trip (24h+ of silence,
 * then a reply) keeps its context — the document-chasing case — and short
 * enough that a forever-growing single conversation cannot.
 */
export const WHATSAPP_CONVERSATION_IDLE_MS = 7 * 24 * HOUR_MS;

/** How long one chat turn may wait for the agent before saying so. */
export const WHATSAPP_TURN_MAX_WAIT_MS = 10 * MINUTE_MS;
/** How the turn polls the agent message between checks. */
export const WHATSAPP_TURN_POLL_INTERVAL_MS = 2 * 1000;
/**
 * How long a message waits for the sender's PREVIOUS turn to finish (turns
 * are serialized per sender) before telling the teammate it is still busy.
 */
export const WHATSAPP_BUSY_MAX_WAIT_MS = 5 * MINUTE_MS;
export const WHATSAPP_BUSY_POLL_INTERVAL_MS = 3 * 1000;

/**
 * Is the free-form window open? `lastInboundAtMs` null = no inbound known
 * (closed: free-form replies are responses, never outreach).
 */
export function isWhatsAppWindowOpen({
  lastInboundAtMs,
  nowMs,
}: {
  lastInboundAtMs: number | null;
  nowMs: number;
}): boolean {
  if (lastInboundAtMs === null) {
    return false;
  }
  // Strictly under: at exactly 24h the window is closed. A last-inbound
  // slightly AHEAD of now (clock skew between Meta and us) reads as open.
  return nowMs - lastInboundAtMs < WHATSAPP_FREE_FORM_WINDOW_MS;
}

export type WhatsAppReopenerDecision =
  | { send: true }
  | { send: false; reason: "too_soon" | "max_attempts" };

/**
 * May a Re-opener go out now? `reopenerCount` is the number sent since the
 * sender's last inbound (reset by every new inbound); `lastReopenerAtMs` is
 * when the latest one was claimed.
 */
export function decideWhatsAppReopener({
  reopenerCount,
  lastReopenerAtMs,
  nowMs,
}: {
  reopenerCount: number;
  lastReopenerAtMs: number | null;
  nowMs: number;
}): WhatsAppReopenerDecision {
  if (reopenerCount >= WHATSAPP_REOPENER_MAX_ATTEMPTS) {
    // Reported first: waiting longer never fixes it.
    return { send: false, reason: "max_attempts" };
  }
  if (
    lastReopenerAtMs !== null &&
    nowMs - lastReopenerAtMs < WHATSAPP_REOPENER_MIN_INTERVAL_MS
  ) {
    return { send: false, reason: "too_soon" };
  }
  return { send: true };
}

/** The sender's cached conversation as the continuity rule sees it. */
export interface WhatsAppConversationThreadState {
  /** False once the cached conversation was deleted. */
  conversationExists: boolean;
  /** The agent the cached conversation was started with. */
  agentConfigurationId: string;
  /** The sender's previous inbound (before the one being routed). */
  lastInboundAtMs: number;
}

/**
 * Does this inbound start a NEW conversation? Yes when there is no thread,
 * the cached conversation is gone, the WhatsApp Agent changed, or the thread
 * has been idle longer than {@link WHATSAPP_CONVERSATION_IDLE_MS}. The
 * Slack thread-cache precedent checks only the first two; the last two keep
 * one unbounded, wrong-agent conversation from accumulating forever.
 */
export function shouldStartNewWhatsAppConversation({
  thread,
  inboundAtMs,
  resolvedAgentConfigurationId,
}: {
  thread: WhatsAppConversationThreadState | null;
  inboundAtMs: number;
  resolvedAgentConfigurationId: string;
}): boolean {
  if (thread === null) {
    return true;
  }
  if (!thread.conversationExists) {
    return true;
  }
  if (thread.agentConfigurationId !== resolvedAgentConfigurationId) {
    return true;
  }
  return inboundAtMs - thread.lastInboundAtMs > WHATSAPP_CONVERSATION_IDLE_MS;
}
