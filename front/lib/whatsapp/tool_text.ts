import type { ToolHandlerResult } from "@app/lib/actions/mcp_internal_actions/tool_definition";
import { Ok } from "@app/types/shared/result";

/**
 * The agent-facing TEXT of the WhatsApp tools (ticket #461, scope (a)) —
 * pure and DB-free so every string the model reads is testable on its own.
 * A refusal or failure must say exactly what happened: the agent relays
 * these strings to the user and decides whether to retry on them.
 */

/**
 * The in-product billing pointer (decision #430: "an in-product pointer —
 * billing lives in your WhatsApp/Meta account"). ONE text, wherever it is
 * shown: the admin connection card and the agent's cap-exhausted guidance.
 */
export const WHATSAPP_BILLING_POINTER_TEXT =
  "WhatsApp messaging costs are billed by Meta directly on your workspace's own WhatsApp account — usage and invoices live in Meta Business Suite > WhatsApp Manager > Billing.";

export function okText(text: string): ToolHandlerResult {
  return new Ok([{ type: "text" as const, text }]);
}

/** An immediate send's outcome, as the tool text layer reads it. */
export interface WhatsAppSendOutcomeText {
  outcome: string;
  wamid?: string;
  reason?: string;
  detail?: string;
  error?: string;
}

/** A tool result describing ONE immediate send (nothing retries it). */
export function describeSendOutcome(
  outcome: WhatsAppSendOutcomeText,
  label: string
): string {
  if (outcome.outcome === "sent") {
    return `${label} sent on WhatsApp (accepted by Meta — delivery follows; a delivered receipt verifies the number if this was its first message).`;
  }
  if (outcome.outcome === "skipped") {
    return `${label} NOT sent — ${whatsappTargetingGuidance(outcome.reason ?? "unknown")}`;
  }
  return `${label} failed and was NOT sent: ${outcome.error ?? "unknown error"}. You can try again.`;
}

/**
 * The guidance the agent sees per targeting skip — actionable, honest, and
 * in the product's vocabulary (Phone Binding, consent, STOP, Verified
 * Number). Everything it offers the user must be something the user can do.
 */
export function whatsappTargetingGuidance(reason: string): string {
  switch (reason) {
    case "no_binding":
      return "This teammate has no Phone Binding in the workspace — ask a workspace admin to add their WhatsApp number first.";
    case "consent_pending":
      return "This teammate has not consented to WhatsApp messages yet (their Phone Binding's consent is pending) — they can opt in via their notification preferences.";
    case "consent_revoked":
      return "This teammate revoked WhatsApp consent, so they cannot be messaged.";
    case "muted_by_user":
      return "This teammate muted WhatsApp notifications (their per-user toggle is off), so they cannot be messaged right now.";
    case "stop_listed":
      return "This teammate sent STOP, which revokes consent globally — no WhatsApp message can be sent to them.";
    case "delivery_previously_failed":
      return "This teammate's number was flagged as not on WhatsApp (delivery failed with 131026) — ask an admin to check the Phone Binding's number.";
    case "no_membership":
      return "This teammate is no longer a member of the workspace, so it cannot message them on WhatsApp.";
    case "cap_exhausted":
      // The cap is a platform setting, not something a workspace admin can change.
      return `The workspace's monthly WhatsApp send cap is exhausted, so no further messages can be sent until next month. ${WHATSAPP_BILLING_POINTER_TEXT}`;
    default:
      return `The message was not sent (${reason}).`;
  }
}
