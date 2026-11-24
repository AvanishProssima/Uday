import { UserResource } from "@app/lib/resources/user_resource";
import { WhatsAppChatThreadResource } from "@app/lib/resources/whatsapp_chat_thread_resource";
import { WhatsAppConnectionResource } from "@app/lib/resources/whatsapp_connection_resource";
import { WhatsAppPhoneBindingResource } from "@app/lib/resources/whatsapp_phone_binding_resource";
import { WhatsAppSendLedgerResource } from "@app/lib/resources/whatsapp_send_ledger_resource";
import { WorkspaceResource } from "@app/lib/resources/workspace_resource";
import logger from "@app/logger/logger";
import {
  launchWhatsAppChatTurnWorkflow,
  launchWhatsAppReopenerWorkflow,
} from "@app/temporal/whatsapp/client";
import { assertNever } from "@app/types/shared/utils/assert_never";
import { isRecord, isString } from "@app/types/shared/utils/general";
import type { WhatsAppNormalizedEventType } from "@app/types/whatsapp";
import type { WhatsAppAgentUsabilityLookup } from "./agent_resolution";
import { classifyInboundWhatsAppMessage } from "./chat_inbound";
import {
  routeInboundWhatsAppMessage,
  type WhatsAppChatTurnLauncher,
  type WhatsAppInboundSilentReason,
} from "./inbound_router";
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
 * - every OTHER inbound message (text, a quick-reply tap, a voice note, a
 *   photo, a document) is ROUTED to two-way chat (ticket #462): to the
 *   conversation the workspace's WhatsApp Agent answers in, then handed to
 *   a Temporal chat-turn workflow. The agent never runs here — this is the
 *   ingest path and keeps answering fast. A `failed` status carrying 131047
 *   (the async window expiry, finding F1) on a chat reply triggers the
 *   Re-opener.
 *
 * Events that cannot bind to state are ignored honestly (the spec: unknown
 * inbound is never replied to): an unknown phoneNumberId (no live
 * connection), an unbound waId, or a message shape with no consent
 * semantics. A bound sender the targeting rule refuses is silent too, with
 * the reason logged. Every application is idempotent — Meta retries
 * webhooks for up to 7 days (WA-2 dedupes; this module tolerates duplicates
 * anyway), and a chat turn is keyed by the inbound's wamid, so a redelivery
 * of a RUNNING turn starts nothing. A turn that already finished is not
 * guarded by that key (Temporal only refuses an open duplicate): WA-2's
 * event dedupe keeps such a redelivery out, and should one get through,
 * the turn's reply is fire-once on the send ledger.
 */

export type WhatsAppEventOutcome =
  | { outcome: "applied" }
  /** An inbound was routed to a chat turn that is now running. */
  | { outcome: "enqueued" }
  /**
   * The chat turn could not be started (Temporal unreachable). The ingest
   * route answers 5xx so the forwarder redelivers — never a silently lost
   * message.
   */
  | { outcome: "launch_failed" }
  /** An inbound from a sender two-way chat must not answer; nothing was sent. */
  | { outcome: "silent"; reason: WhatsAppInboundSilentReason }
  | { outcome: "no_connection" }
  | { outcome: "no_binding" }
  | { outcome: "unhandled"; detail: string };

/** Starts the Re-opener for one expired chat reply (the async 131047 path). */
export type WhatsAppReopenerLauncher = (args: {
  workspaceId: string;
  userId: string;
  threadModelId: number;
  /** The status event's id — the workflow id, so a redelivery fires once. */
  eventId: string;
}) => Promise<void>;

/** The edges a test stands in for: the clock, Temporal, the agent lookup. */
export interface WhatsAppEventProcessorDependencies {
  now?: () => Date;
  launchChatTurn?: WhatsAppChatTurnLauncher;
  launchReopener?: WhatsAppReopenerLauncher;
  isAgentUsable?: WhatsAppAgentUsabilityLookup;
}

export async function applyWhatsAppNormalizedEvent({
  event,
  dependencies = {},
}: {
  event: WhatsAppNormalizedEventType;
  dependencies?: WhatsAppEventProcessorDependencies;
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
    return applyStatusEvent({ event, workspaceRef, dependencies });
  }
  return applyMessageEvent({ event, workspaceRef, dependencies });
}

async function applyStatusEvent({
  event,
  workspaceRef,
  dependencies,
}: {
  event: Extract<WhatsAppNormalizedEventType, { kind: "status" }>;
  workspaceRef: { sId: string; id: number };
  dependencies: WhatsAppEventProcessorDependencies;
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
    if (event.errorCode === WINDOW_EXPIRED_ERROR_CODE) {
      await triggerReopenerForExpiredChatReply({
        event,
        workspaceRef,
        launchReopener:
          dependencies.launchReopener ?? launchWhatsAppReopenerWorkflow,
      });
    }
    return applied ? { outcome: "applied" } : { outcome: "no_binding" };
  }
  // sent / read / anything Meta adds later: no binding state change (the
  // ledger correlation above already consumed the receipt).
  return { outcome: "unhandled", detail: `status:${event.status}` };
}

/** Meta's 131047: the 24h free-form window had closed (probe finding F1). */
const WINDOW_EXPIRED_ERROR_CODE = 131_047;

/**
 * The Re-opener's ASYNC trigger (ticket #462, probe finding F1): Meta
 * ACCEPTS an out-of-window free-form send and reports the expiry later, as
 * a `failed` status carrying 131047. The reply is identified by its wamid on
 * the send ledger; only a chat reply can expire this way — every Phase-1
 * send is a template, which Meta delivers at any time. The Re-opener itself
 * is a Graph call, so it is started as a workflow, never run here.
 */
async function triggerReopenerForExpiredChatReply({
  event,
  workspaceRef,
  launchReopener,
}: {
  event: Extract<WhatsAppNormalizedEventType, { kind: "status" }>;
  workspaceRef: { sId: string; id: number };
  launchReopener: WhatsAppReopenerLauncher;
}): Promise<void> {
  const reply = await WhatsAppSendLedgerResource.fetchByWamid(event.wamid);
  if (!reply || reply.kind !== "chat_reply" || reply.bindingId === null) {
    return;
  }
  const thread =
    await WhatsAppChatThreadResource.fetchByBindingModelIdForWorkspaceModelId({
      workspaceModelId: workspaceRef.id,
      bindingModelId: reply.bindingId,
    });
  if (!thread) {
    return;
  }
  const [user] = await UserResource.fetchByModelIds([thread.userId]);
  if (!user) {
    return;
  }
  await launchReopener({
    workspaceId: workspaceRef.sId,
    userId: user.sId,
    threadModelId: thread.id,
    eventId: event.eventId,
  });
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
  dependencies,
}: {
  event: Extract<WhatsAppNormalizedEventType, { kind: "message" }>;
  workspaceRef: { sId: string; id: number };
  dependencies: WhatsAppEventProcessorDependencies;
}): Promise<WhatsAppEventOutcome> {
  // The mechanical text path of the consent boundary comes first: a typed
  // STOP revokes consent and is never answered. Audio is deliberately NOT
  // matched here — the F5 seam (probe finding F5 / spec amendment 4) is
  // applyWhatsAppStop(source: "transcribed_stop"), which the chat turn
  // calls once a voice note is transcribed; a text-match on an audio
  // message's caption would be a false consent boundary.
  if (event.type === "text" && isString(event.text)) {
    if (isStopWhatsAppText(event.text)) {
      const applied = await applyWhatsAppStop({
        workspace: workspaceRef,
        waId: event.waId,
        source: "stop_inbound",
        waBsuid: event.fromUserId,
      });
      return applied ? { outcome: "applied" } : { outcome: "no_binding" };
    }
  }

  const inbound = classifyInboundWhatsAppMessage(event);
  if (inbound === null) {
    return { outcome: "unhandled", detail: `message:${event.type}:no-content` };
  }
  const routed = await routeInboundWhatsAppMessage({
    inbound,
    workspaceRef,
    dependencies: {
      now: dependencies.now,
      isAgentUsable: dependencies.isAgentUsable,
      launchChatTurn:
        dependencies.launchChatTurn ?? launchWhatsAppChatTurnWorkflow,
    },
  });
  switch (routed.outcome) {
    case "routed":
      return { outcome: "enqueued" };
    case "launch_failed":
      return { outcome: "launch_failed" };
    case "silent":
      return { outcome: "silent", reason: routed.reason };
    default:
      return assertNever(routed);
  }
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
