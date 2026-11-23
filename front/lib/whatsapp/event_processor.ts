import { WhatsAppConnectionResource } from "@app/lib/resources/whatsapp_connection_resource";
import { WhatsAppPhoneBindingResource } from "@app/lib/resources/whatsapp_phone_binding_resource";
import { WhatsAppSendLedgerResource } from "@app/lib/resources/whatsapp_send_ledger_resource";
import { WorkspaceResource } from "@app/lib/resources/workspace_resource";
import logger from "@app/logger/logger";
import { isRecord, isString } from "@app/types/shared/utils/general";
import type { WhatsAppNormalizedEventType } from "@app/types/whatsapp";
import { toWaIdForm } from "./phone";
import { applyWhatsAppStop } from "./phone_bindings";
import { isStopWhatsAppText } from "./stop";

/**
 * Applies WA-2's normalized WhatsApp webhook events to the workspace's
 * Phone Bindings (ticket #460). The ingestion side (connectors) forwards
 * events verbatim; this module is the ONLY state-mutating consumer:
 *
 * - `delivered` status -> the binding becomes a Verified Number
 *   (CONTEXT.md) — first delivered outbound sets `verifiedAt`. ACCEPTED IS
 *   NOT DELIVERED (probe finding F1): delivery truth lives HERE, never on
 *   the send's 200 + wamid.
 * - `failed` status -> the binding is flagged in-product with actionable
 *   messaging: 131026 (recipient not on WhatsApp — check the number or the
 *   colleague's WhatsApp), 131047 (the async 24h-window expiry, finding F1
 *   — not a bad number; the re-opener's trigger in WA-6), anything else
 *   surfaced verbatim.
 * - `message` with a standalone "stop" text (any case) -> consent revoked
 *   through the F5 seam ({@link applyWhatsAppStop}); WA-6's transcription
 *   will call that seam directly with source "transcribed_stop" for voice
 *   notes (probe finding F5) — this text path ships now.
 *
 * Events that cannot bind to state are ignored honestly (the spec: unknown
 * inbound is never replied to): an unknown phoneNumberId (no live
 * connection), an unbound waId, or a message shape with no consent
 * semantics. Every application is idempotent — Meta retries webhooks for
 * up to 7 days (WA-2 dedupes; this module tolerates duplicates anyway).
 */

export type WhatsAppEventOutcome =
  | { outcome: "applied" }
  | { outcome: "no_connection" }
  | { outcome: "no_binding" }
  | { outcome: "unhandled"; detail: string };

export async function applyWhatsAppNormalizedEvent({
  event,
}: {
  event: WhatsAppNormalizedEventType;
}): Promise<WhatsAppEventOutcome> {
  const connection = await WhatsAppConnectionResource.fetchByPhoneNumberId(
    event.phoneNumberId
  );
  if (!connection) {
    logger.info(
      { phoneNumberId: event.phoneNumberId, eventId: event.eventId },
      "WhatsApp event for an unknown phone_number_id — ignored"
    );
    return { outcome: "no_connection" };
  }
  const workspaces = await WorkspaceResource.fetchByModelIds([
    connection.workspaceId,
  ]);
  const workspace = workspaces[0];
  if (!workspace) {
    logger.error(
      { workspaceId: connection.workspaceId, eventId: event.eventId },
      "WhatsApp event's connection references a missing workspace — ignored"
    );
    return { outcome: "no_connection" };
  }
  const workspaceRef = { sId: workspace.sId, id: workspace.id };

  if (event.kind === "status") {
    return applyStatusEvent({ event, workspaceRef });
  }
  return applyMessageEvent({ event, workspaceRef });
}

async function applyStatusEvent({
  event,
  workspaceRef,
}: {
  event: Extract<WhatsAppNormalizedEventType, { kind: "status" }>;
  workspaceRef: { sId: string; id: number };
}): Promise<WhatsAppEventOutcome> {
  // Delivery-receipt correlation onto the send ledger FIRST (ticket #461,
  // probe amendment 6): every status receipt about OUR send updates the
  // row minted at send acceptance — the status trail (sent -> delivered ->
  // read | failed) and the receipt's pricing {billable, pricingModel,
  // category}. This runs for every status class, including ones that don't
  // touch binding state (sent/read). A receipt for a wamid we never
  // recorded (e.g. a Phase-2 free-form reply) is a no-op.
  await correlateLedgerStatus(event);

  if (event.status === "delivered") {
    const applied = await markBindingDelivered({
      workspaceRef,
      waId: event.waId,
      waBsuid: event.recipientUserId,
    });
    return applied ? { outcome: "applied" } : { outcome: "no_binding" };
  }
  if (event.status === "failed") {
    const applied = await flagBindingDeliveryFailure({
      workspaceRef,
      waId: event.waId,
      errorCode: event.errorCode ?? null,
      errorTitle: event.errorTitle ?? "Delivery failed",
      waBsuid: event.recipientUserId,
    });
    return applied ? { outcome: "applied" } : { outcome: "no_binding" };
  }
  // sent / read / anything Meta adds later: no binding state change (the
  // ledger correlation above already consumed the receipt).
  return { outcome: "unhandled", detail: `status:${event.status}` };
}

/**
 * The WA-5 send-ledger correlation: status + pricing land on the ledger row
 * by wamid. Never throws past the processor (a correlation failure must not
 * block the binding-state application below it).
 */
async function correlateLedgerStatus(
  event: Extract<WhatsAppNormalizedEventType, { kind: "status" }>
): Promise<void> {
  try {
    const row = await WhatsAppSendLedgerResource.fetchByWamid(event.wamid);
    if (!row) {
      return;
    }
    await row.recordDeliveryStatus({
      status: event.status,
      pricing: event.pricing,
      errorCode: event.errorCode ?? null,
    });
  } catch (err) {
    logger.warn(
      { eventId: event.eventId, wamid: event.wamid, err },
      "WhatsApp send-ledger correlation failed"
    );
  }
}

async function applyMessageEvent({
  event,
  workspaceRef,
}: {
  event: Extract<WhatsAppNormalizedEventType, { kind: "message" }>;
  workspaceRef: { sId: string; id: number };
}): Promise<WhatsAppEventOutcome> {
  // The mechanical text path of the consent boundary. Audio messages are
  // deliberately NOT matched here — the F5 seam (probe finding F5 / spec
  // amendment 4) is applyWhatsAppStop(source: "transcribed_stop"), called
  // by WA-6 once the inbound audio is transcribed; a text-match on an
  // audio message's caption would be a false consent boundary.
  if (event.type !== "text" || !isString(event.text)) {
    return { outcome: "unhandled", detail: `message:${event.type}` };
  }
  if (!isStopWhatsAppText(event.text)) {
    return { outcome: "unhandled", detail: "message:text-not-stop" };
  }

  const applied = await applyWhatsAppStop({
    workspace: workspaceRef,
    waId: event.waId,
    source: "stop_inbound",
    waBsuid: event.fromUserId,
  });
  return applied ? { outcome: "applied" } : { outcome: "no_binding" };
}

// ─── binding state transitions ───────────────────────────────────────────────

async function markBindingDelivered({
  workspaceRef,
  waId,
  waBsuid,
}: {
  workspaceRef: { sId: string; id: number };
  waId: string;
  waBsuid?: string;
}): Promise<boolean> {
  const binding = await fetchBindingForWaId(workspaceRef, waId);
  if (!binding) {
    return false;
  }
  // recordDelivered is idempotent: the first delivered timestamp is the
  // Verified Number's.
  await binding.recordDelivered({ waBsuid });
  return true;
}

async function flagBindingDeliveryFailure({
  workspaceRef,
  waId,
  errorCode,
  errorTitle,
  waBsuid,
}: {
  workspaceRef: { sId: string; id: number };
  waId: string;
  errorCode: number | null;
  errorTitle: string;
  waBsuid?: string;
}): Promise<boolean> {
  const binding = await fetchBindingForWaId(workspaceRef, waId);
  if (!binding) {
    return false;
  }
  await binding.recordDeliveryFailure({
    code: errorCode,
    message: deliveryFailureGuidance(errorCode, errorTitle),
    waBsuid,
  });
  return true;
}

/**
 * The in-product actionable messaging per failure class (the admin surface
 * renders this on the flagged binding): 131026 = fix the number or accept
 * the colleague is not on WhatsApp; 131047 = not a bad number — the 24h
 * customer-service window expired (the re-opener's domain, WA-6); anything
 * else = Meta's own title, verbatim.
 */
function deliveryFailureGuidance(
  errorCode: number | null,
  errorTitle: string
): string {
  if (errorCode === 131_026) {
    return `Delivery failed (131026): this number does not appear to be on WhatsApp. Check the number for typos, or remove the binding if the colleague is not on WhatsApp.`;
  }
  if (errorCode === 131_047) {
    return `Delivery failed (131047): the 24-hour window for free-form messages expired before delivery. The number itself is fine — outside-window sends need a template (this failure is the Re-opener's trigger).`;
  }
  return `Delivery failed${errorCode !== null ? ` (code ${errorCode})` : ""}: ${errorTitle}`;
}

async function fetchBindingForWaId(
  workspaceRef: { sId: string; id: number },
  waId: string
) {
  return WhatsAppPhoneBindingResource.fetchByPhoneForWorkspaceModelId(
    workspaceRef.id,
    toWaIdForm(waId)
  );
}

// Runtime guard used by the events route to sanity-check a forwarded event
// before the typed zod schema validates it (defense in depth — the route
// validates with zod; this keeps the processor honest if called directly).
export function isWhatsAppNormalizedEventShape(
  value: unknown
): value is WhatsAppNormalizedEventType {
  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    return false;
  }
  if (!isRecord(value)) {
    return false;
  }
  if (value.kind !== "message" && value.kind !== "status") {
    return false;
  }
  return (
    isString(value.eventId) &&
    isString(value.phoneNumberId) &&
    isString(value.wamid) &&
    isString(value.waId)
  );
}
