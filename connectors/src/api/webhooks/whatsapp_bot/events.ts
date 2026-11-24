/**
 * Normalized WhatsApp webhook events — the internal contract WA-2 emits and
 * every later WhatsApp ticket (routing, two-way chat, consent) consumes.
 *
 * Scope (ticket #458): ingestion only. Events carry the routing keys later
 * tickets need (`metadata.phone_number_id` = which connected number,
 * `wa_id` = sender/recipient phone without `+`, `wamid` = message identity),
 * a `content ref` (text body or media id/mime), the BSUID identifiers
 * Meta ships alongside the phone numbers (spec #456 probe-amendment 5:
 * store both identifiers from day one), and delivery-receipt pricing
 * (probe-amendment 6: the send ledger consumes it directly).
 */

export type WhatsAppMediaRef = {
  id: string;
  mimeType?: string;
  sha256?: string;
  caption?: string;
};

/** Delivery-receipt pricing (spec #456 probe-amendment 6) — the send-ledger
 * keys, as Meta reports them (`pricing.pricing_model` → `pricingModel`). */
export type WhatsAppStatusPricing = {
  billable?: boolean;
  pricingModel?: string;
  category?: string;
};

export type WhatsAppInboundMessageEvent = {
  kind: "message";
  /**
   * Dedupe key: the inbound wamid (unique per message). Meta retries
   * undelivered webhooks for up to 7 days, resending byte-identical
   * payloads (research.md §6.3).
   */
  eventId: string;
  /** `metadata.phone_number_id` — which business number received the message. */
  phoneNumberId: string;
  wamid: string;
  /** Sender's phone, no leading `+` (e.g. "919876543210"). */
  waId: string;
  /**
   * Meta BSUID identifying the same sender behind the phone number
   * (`messages[].from_user_id` — e.g. "US.13491208655302741918"); present on
   * every message the live probe captured. Spec #456 probe-amendment 5.
   */
  fromUserId?: string;
  /** Message type as Meta reports it (text, audio, image, document, ...). */
  type: string;
  /** Epoch-seconds string as Meta reports it. */
  timestamp: string | null;
  /** `contacts[0].profile.name` — self-set by the sender, unreliable. */
  profileName?: string;
  /**
   * Text body, for `type: "text"` messages — and, for `type: "interactive"`
   * messages, the label of the quick-reply button the sender tapped (ticket
   * #462): a tap reads exactly as if the sender had typed the label.
   */
  text?: string;
  /** Media reference (id + mime), for media-bearing messages. */
  media?: WhatsAppMediaRef;
};

export type WhatsAppInboundStatusEvent = {
  kind: "status";
  /**
   * Dedupe key: `wamid:status:timestamp`. The same wamid legitimately
   * carries several statuses over its life (sent → delivered → read); only
   * a byte-identical retry shares all three components.
   */
  eventId: string;
  /** `metadata.phone_number_id` — which business number sent the message. */
  phoneNumberId: string;
  /** The wamid of OUR outbound message this receipt is about. */
  wamid: string;
  /** Recipient's phone (statuses[].recipient_id), no leading `+`. */
  waId: string;
  /**
   * Meta BSUID identifying the same recipient behind the phone number
   * (`statuses[].recipient_user_id` — e.g. "IN.4285923475070628");
   * spec #456 probe-amendment 5.
   */
  recipientUserId?: string;
  /** One of "sent" | "delivered" | "read" | "failed"; kept open because Meta
   * can ship new values (research.md §6.3). */
  status: string;
  /** Epoch-seconds string of the status transition. */
  timestamp: string | null;
  /** Delivery pricing (billable / PMP / category) when Meta includes it —
   * the send ledger consumes these keys directly (probe-amendment 6). */
  pricing?: WhatsAppStatusPricing;
  /** First error's code, for `failed` statuses (e.g. 131026 not-on-WhatsApp). */
  errorCode?: number;
  errorTitle?: string;
};

export type WhatsAppNormalizedEvent =
  | WhatsAppInboundMessageEvent
  | WhatsAppInboundStatusEvent;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function asString(value: unknown): string | undefined {
  return typeof value === "string" ? value : undefined;
}

function isBoolean(value: unknown): value is boolean {
  return typeof value === "boolean";
}

/**
 * Normalizes a raw WhatsApp webhook POST body into internal events. Total:
 * never throws — any shape deviation yields no event for that part (Meta
 * payloads we don't understand must not break ingestion of the rest).
 *
 * Layout walked: `object === "whatsapp_business_account"` →
 * `entry[].changes[]` with `field === "messages"` →
 * `value.{metadata, contacts, messages, statuses}`. Other subscription
 * fields (template status, account updates) are not in WA-2 scope and
 * normalize to nothing.
 */
export function normalizeWhatsAppWebhookPayload(
  payload: unknown
): WhatsAppNormalizedEvent[] {
  if (!isRecord(payload) || payload.object !== "whatsapp_business_account") {
    return [];
  }
  if (!Array.isArray(payload.entry)) {
    return [];
  }
  const events: WhatsAppNormalizedEvent[] = [];
  for (const entry of payload.entry) {
    if (!isRecord(entry) || !Array.isArray(entry.changes)) {
      continue;
    }
    for (const change of entry.changes) {
      if (!isRecord(change) || change.field !== "messages") {
        continue;
      }
      if (isRecord(change.value)) {
        events.push(...normalizeChangeValue(change.value));
      }
    }
  }
  return events;
}

function normalizeChangeValue(
  value: Record<string, unknown>
): WhatsAppNormalizedEvent[] {
  const phoneNumberId = isRecord(value.metadata)
    ? (asString(value.metadata.phone_number_id) ?? "")
    : "";
  const profileName = Array.isArray(value.contacts)
    ? firstContactProfileName(value.contacts)
    : undefined;

  const events: WhatsAppNormalizedEvent[] = [];
  if (Array.isArray(value.messages)) {
    for (const message of value.messages) {
      if (!isRecord(message)) {
        continue;
      }
      const wamid = asString(message.id);
      const waId = asString(message.from);
      const type = asString(message.type);
      if (wamid === undefined || waId === undefined || type === undefined) {
        // Contract fields missing: not an actionable inbound message.
        continue;
      }
      const fromUserId = asString(message.from_user_id);
      const event: WhatsAppInboundMessageEvent = {
        kind: "message",
        eventId: wamid,
        phoneNumberId,
        wamid,
        waId,
        type,
        timestamp: asString(message.timestamp) ?? null,
        ...(profileName !== undefined ? { profileName } : {}),
        ...(fromUserId !== undefined ? { fromUserId } : {}),
        ...(type === "text" && isRecord(message.text)
          ? pickTextBody(message.text)
          : {}),
        ...(type === "interactive"
          ? pickButtonReplyTitle(message.interactive)
          : {}),
        ...pickMediaRef(message, type),
      };
      events.push(event);
    }
  }
  if (Array.isArray(value.statuses)) {
    for (const status of value.statuses) {
      if (!isRecord(status)) {
        continue;
      }
      const wamid = asString(status.id);
      const statusValue = asString(status.status);
      if (wamid === undefined || statusValue === undefined) {
        continue;
      }
      const timestamp = asString(status.timestamp) ?? null;
      const recipientUserId = asString(status.recipient_user_id);
      const pricing = isRecord(status.pricing)
        ? pickStatusPricing(status.pricing)
        : undefined;
      const firstError = Array.isArray(status.errors)
        ? (status.errors.find(isRecord) ?? undefined)
        : undefined;
      const errorCode =
        firstError !== undefined && isNumber(firstError.code)
          ? firstError.code
          : undefined;
      const errorTitle =
        firstError !== undefined ? asString(firstError.title) : undefined;
      const event: WhatsAppInboundStatusEvent = {
        kind: "status",
        eventId: `${wamid}:${statusValue}:${timestamp ?? ""}`,
        phoneNumberId,
        wamid,
        waId: asString(status.recipient_id) ?? "",
        status: statusValue,
        timestamp,
        ...(recipientUserId !== undefined ? { recipientUserId } : {}),
        ...(pricing !== undefined ? { pricing } : {}),
        ...(errorCode !== undefined ? { errorCode } : {}),
        ...(errorTitle !== undefined ? { errorTitle } : {}),
      };
      events.push(event);
    }
  }
  return events;
}

function isNumber(value: unknown): value is number {
  return typeof value === "number";
}

// Media-bearing messages put their payload under the type key
// (`message.image`, `message.audio`, `message.document`, ...) with at least
// an `id`; the reference (id + mime + hash + caption) is what the event
// carries — the bytes must be fetched from Meta separately (5-minute URL
// expiry, research.md §7.3) and are a later ticket's concern.
function pickMediaRef(
  message: Record<string, unknown>,
  type: string
): Pick<WhatsAppInboundMessageEvent, "media"> {
  const content = message[type];
  if (!isRecord(content)) {
    return {};
  }
  const id = asString(content.id);
  if (id === undefined) {
    return {};
  }
  const mimeType = asString(content.mime_type);
  const sha256 = asString(content.sha256);
  const caption = asString(content.caption);
  return {
    media: {
      id,
      ...(mimeType !== undefined ? { mimeType } : {}),
      ...(sha256 !== undefined ? { sha256 } : {}),
      ...(caption !== undefined ? { caption } : {}),
    },
  };
}

function firstContactProfileName(contacts: unknown[]): string | undefined {
  for (const contact of contacts) {
    if (!isRecord(contact) || !isRecord(contact.profile)) {
      continue;
    }
    const name = asString(contact.profile.name);
    if (name !== undefined) {
      return name;
    }
  }
  return undefined;
}

// Delivery pricing rides statuses when Meta includes it ({billable, PMP,
// category} are the send-ledger keys, probe-amendment 6); unknown shape
// yields no pricing rather than a partial guess.
function pickStatusPricing(
  pricing: Record<string, unknown>
): WhatsAppStatusPricing | undefined {
  const billable = isBoolean(pricing.billable) ? pricing.billable : undefined;
  const pricingModel = asString(pricing.pricing_model);
  const category = asString(pricing.category);
  if (
    billable === undefined &&
    pricingModel === undefined &&
    category === undefined
  ) {
    return undefined;
  }
  return {
    ...(billable !== undefined ? { billable } : {}),
    ...(pricingModel !== undefined ? { pricingModel } : {}),
    ...(category !== undefined ? { category } : {}),
  };
}

function pickTextBody(
  text: Record<string, unknown>
): Pick<WhatsAppInboundMessageEvent, "text"> {
  const body = asString(text.body);
  return body !== undefined ? { text: body } : {};
}

// A quick-reply tap arrives as `interactive.type === "button_reply"`, with the
// tapped label on `button_reply.title` (`button_reply.text`, when present, is
// the text of the message the button was attached to — not what the sender
// said). Any other interactive shape carries no text.
function pickButtonReplyTitle(
  interactive: unknown
): Pick<WhatsAppInboundMessageEvent, "text"> {
  if (
    !isRecord(interactive) ||
    interactive.type !== "button_reply" ||
    !isRecord(interactive.button_reply)
  ) {
    return {};
  }
  const title = asString(interactive.button_reply.title);
  return title !== undefined ? { text: title } : {};
}
