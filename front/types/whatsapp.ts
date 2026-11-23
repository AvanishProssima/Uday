/**
 * Client-facing WhatsApp Connection types (ticket #459). The serialized
 * shape the workspace admin surface reads — no Sequelize models here
 * (BACK4).
 */

import type {
  WhatsAppCatalogLanguage,
  WhatsAppCatalogTemplateName,
} from "@app/lib/whatsapp/templates";

/** One standard-catalog entry's creation state (the connect flow's report). */
export type WhatsAppCatalogEntryOutcomeType = "created" | "existed" | "failed";

export interface WhatsAppCatalogEntryStateType {
  name: WhatsAppCatalogTemplateName;
  language: WhatsAppCatalogLanguage;
  outcome: WhatsAppCatalogEntryOutcomeType;
  remoteId: string | null;
  errorCode: number | null;
  errorSubcode: number | null;
  errorMessage: string | null;
}

/** The monthly send-cap state (ticket #461, scope (e)) — the admin read. */
export interface WhatsAppMonthlyCapStateType {
  /** The workspace's configured monthly send cap. */
  limit: number;
  /** Accepted sends this IST calendar month (the send ledger's count). */
  usedThisMonth: number;
}

/** What a queued WhatsApp notification is (CONTEXT.md "Reminder" and its automated siblings). */
export type WhatsAppNotificationKindType =
  | "reminder"
  | "due_sweep_24h"
  | "due_sweep_at_due"
  | "due_digest";

/** The notification queue's lifecycle: queued → sending → sent | failed | skipped. */
export type WhatsAppNotificationStatusType =
  | "queued"
  | "sending"
  | "sent"
  | "failed"
  | "skipped";

/** Where a send accepted by Meta came from (the send ledger's `kind`). */
export type WhatsAppSendKindType =
  | WhatsAppNotificationKindType
  | "task_assignment"
  | "agent_tool_document_request"
  /** Two-way chat: the agent's free-form answer to an inbound (ticket #462). */
  | "chat_reply"
  /** Two-way chat: a Re-opener utility template. */
  | "chat_reopener";

/** The workspace's WhatsApp Connection as the admin surface sees it. */
export interface WhatsAppConnectionType {
  sId: string;
  wabaId: string;
  phoneNumberId: string;
  displayPhoneNumber: string | null;
  verifiedName: string | null;
  /** The core OAuth connection id — token resolvable at send time. */
  oauthConnectionId: string;
  /** The connected workspace's feature-flag state at serialization time. */
  createdAt: string;
  catalogState: WhatsAppCatalogEntryStateType[];
  /**
   * The monthly send cap state (decision #430: the runaway-sweep safety
   * valve + the in-product cost visibility v1 ships). Null when the
   * workspace has no live connection.
   */
  monthlyCap: WhatsAppMonthlyCapStateType | null;
  /**
   * The workspace's WhatsApp Agent as designated by an admin (ticket #462) —
   * null when nothing is designated and the workspace default answers.
   */
  whatsappAgent: WhatsAppDesignatedAgentType | null;
}

/** The admin-designated WhatsApp Agent (CONTEXT.md "WhatsApp Agent"). */
export interface WhatsAppDesignatedAgentType {
  /** The agent's sId. */
  agentConfigurationId: string;
  /** Its display name at serialization time. */
  agentName: string;
}

// ─── Phone Bindings (ticket #460, decision #427) ─────────────────────────────

/**
 * Consent lifecycle (CONTEXT.md "Consent"): granted by the teammate's own
 * in-product action or an admin attestation; revoked by STOP or the
 * per-user toggle.
 */
export type WhatsAppConsentStateType = "pending" | "granted" | "revoked";

/**
 * How the current consent state was reached. `checkbox` = the teammate's own
 * in-product action (preferred); `admin_attestation` = the workspace admin's
 * attestation (fallback, workspace members only); `stop_inbound` = the STOP
 * keyword (text); `transcribed_stop` = STOP intent transcribed from inbound
 * audio (probe finding F5 / spec amendment 4 — WA-6's transcription calls
 * the same consent seam); `user_toggle` = the per-user WhatsApp toggle.
 */
export type WhatsAppConsentSourceType =
  | "checkbox"
  | "admin_attestation"
  | "stop_inbound"
  | "transcribed_stop"
  | "user_toggle";

/** The last failed-delivery record (the binding's in-product flag). */
export interface WhatsAppDeliveryErrorType {
  /** Meta's error code (131026 not-on-WhatsApp, 131047 window-expired...). */
  code: number | null;
  message: string;
  /** ISO timestamp of the failed status event. */
  at: string;
}

/**
 * A Phone Binding (CONTEXT.md): a teammate's phone number tied to their
 * user, within one workspace. `phone` is the stored bare form (no "+");
 * `verifiedAt` set = a Verified Number (first delivered outbound); a
 * delivery failure flags the binding via `lastDeliveryError`; `stoppedAt`
 * set = on the STOP list (sends refused at the boundary).
 */
export interface WhatsAppPhoneBindingType {
  sId: string;
  /** The bound teammate's user sId. */
  userId: string;
  /** Bare digits, no "+" — the stored + comparison form (WA-1 phone.ts). */
  phone: string;
  consentState: WhatsAppConsentStateType;
  consentSource: WhatsAppConsentSourceType | null;
  /** The per-user WhatsApp toggle (mute). STOP syncs it off. */
  whatsappEnabled: boolean;
  /** Set when the first outbound message to this number was delivered. */
  verifiedAt: string | null;
  /** Set when an inbound STOP revoked consent — the STOP list membership. */
  stoppedAt: string | null;
  lastDeliveryError: WhatsAppDeliveryErrorType | null;
  /** Meta BSUID observed on events, when present (probe amendment 5). */
  waBsuid: string | null;
  createdAt: string;
}

/**
 * The WhatsApp normalized-event mirror (WA-2's connectors surface,
 * `connectors/src/api/webhooks/whatsapp_bot/events.ts`). front cannot import
 * the connectors package — this mirror is the ingest contract, validated
 * with zod at the events route before any application.
 */

/** Delivery-receipt pricing (probe amendment 6) — send-ledger keys. */
export type WhatsAppStatusPricingType = {
  billable?: boolean;
  pricingModel?: string;
  category?: string;
};

export type WhatsAppInboundMessageEventType = {
  kind: "message";
  eventId: string;
  phoneNumberId: string;
  wamid: string;
  /** Sender's phone, no leading "+". */
  waId: string;
  /** Meta BSUID for the sender, when Meta ships it (probe amendment 5). */
  fromUserId?: string;
  type: string;
  timestamp: string | null;
  profileName?: string;
  text?: string;
  media?: {
    id: string;
    mimeType?: string;
    sha256?: string;
    caption?: string;
  };
};

export type WhatsAppInboundStatusEventType = {
  kind: "status";
  eventId: string;
  phoneNumberId: string;
  /** The wamid of OUR outbound message this receipt is about. */
  wamid: string;
  /** Recipient's phone (statuses[].recipient_id), no leading "+". */
  waId: string;
  /** Meta BSUID for the recipient, when Meta ships it (probe amendment 5). */
  recipientUserId?: string;
  /** "sent" | "delivered" | "read" | "failed" (kept open like WA-2's). */
  status: string;
  timestamp: string | null;
  pricing?: WhatsAppStatusPricingType;
  errorCode?: number;
  errorTitle?: string;
};

export type WhatsAppNormalizedEventType =
  | WhatsAppInboundMessageEventType
  | WhatsAppInboundStatusEventType;
