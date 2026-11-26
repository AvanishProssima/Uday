import { isString } from "@app/types/shared/utils/general";
import type { WhatsAppInboundMessageEventType } from "@app/types/whatsapp";

/**
 * The pure half of inbound routing (ticket #462): what two-way chat
 * understands of an inbound message, expressed as the payload the chat-turn
 * workflow receives (serializable: it crosses the Temporal boundary). No DB,
 * no clock — the one time value comes from Meta's own message timestamp, so
 * a delayed event cannot lie about when the message arrived.
 *
 * Understood: text; a quick-reply button tap (an `interactive` message whose
 * title the ingestion layer surfaces as `text`); a voice note, photo or
 * document (as a media REFERENCE — the bytes are fetched by the turn, inside
 * the 5-minute URL lifetime).
 *
 * A message two-way chat cannot act on is `unsupported`, so a bound teammate
 * gets one honest notice instead of silence: a type chat cannot read (the
 * notice names it), or a voice note / photo / document whose event carries
 * no media reference (the attachment could not be opened — which is what the
 * teammate is told, because the type itself IS supported).
 *
 * Only a text message that carries no text has nothing to act on at all: it
 * classifies as null and is ignored.
 */

export type WhatsAppChatMediaKind = "voice_note" | "image" | "document";

export interface WhatsAppChatInbound {
  wamid: string;
  /** The sender's phone, bare — the consent seam's addressing key. */
  waId: string;
  /** Meta's BSUID for the sender, when Meta ships it (probe finding F6). */
  waBsuid: string | null;
  /**
   * When Meta received the message (ISO) — the 24h window anchor. Null when
   * Meta's timestamp is missing or unreadable; the router fills it with now.
   */
  inboundAtISO: string | null;
  kind: "text" | "media" | "unsupported";
  /** The text body, a media caption, or a button's title. */
  text: string | null;
  media: {
    id: string;
    mimeType: string | null;
    sha256: string | null;
  } | null;
  mediaKind: WhatsAppChatMediaKind | null;
  /**
   * The Meta message type two-way chat cannot read (for the honest notice).
   * Null unless `kind` is "unsupported" because of the TYPE — in particular
   * null when a supported media type's event carried no media reference.
   */
  unsupportedType: string | null;
}

const MEDIA_KIND_BY_TYPE: ReadonlyMap<string, WhatsAppChatMediaKind> = new Map([
  ["audio", "voice_note"],
  ["image", "image"],
  ["document", "document"],
]);

/**
 * Classify an inbound message. Null when there is nothing to act on at all
 * (a text message without text, or a reaction) — the caller ignores it.
 */
export function classifyInboundWhatsAppMessage(
  event: WhatsAppInboundMessageEventType
): WhatsAppChatInbound | null {
  const text = isString(event.text) ? event.text : null;
  if (event.type === "text" || event.type === "interactive") {
    return text === null
      ? null
      : {
          wamid: event.wamid,
          waId: event.waId,
          waBsuid: event.fromUserId ?? null,
          inboundAtISO: toIsoOrNull(event.timestamp),
          kind: "text",
          text,
          media: null,
          mediaKind: null,
          unsupportedType: null,
        };
  }
  // A reaction (a thumbs-up on an answer) carries no request, so it is
  // ignored rather than answered — unlike a type chat cannot read, which a
  // bound teammate is honestly told about (operator decision, 2026-11-25).
  if (event.type === "reaction") {
    return null;
  }
  const mediaKind = MEDIA_KIND_BY_TYPE.get(event.type);
  if (mediaKind !== undefined && event.media !== undefined) {
    return {
      wamid: event.wamid,
      waId: event.waId,
      waBsuid: event.fromUserId ?? null,
      inboundAtISO: toIsoOrNull(event.timestamp),
      kind: "media",
      // A photo or document caption rides on the media reference.
      text: isString(event.media.caption) ? event.media.caption : null,
      media: {
        id: event.media.id,
        mimeType: event.media.mimeType ?? null,
        sha256: event.media.sha256 ?? null,
      },
      mediaKind,
      unsupportedType: null,
    };
  }
  return {
    wamid: event.wamid,
    waId: event.waId,
    waBsuid: event.fromUserId ?? null,
    inboundAtISO: toIsoOrNull(event.timestamp),
    kind: "unsupported",
    text,
    media: null,
    mediaKind: null,
    // A supported media type WITHOUT its media reference (a malformed
    // event) names no unsupported type: the type itself is supported, and
    // only the attachment could not be opened.
    unsupportedType: mediaKind === undefined ? event.type : null,
  };
}

/**
 * When an event happened. Meta reports epoch SECONDS as a string; anything
 * else is unreadable and falls back to `now` rather than a guess.
 */
export function parseWhatsAppEventTimestamp(
  timestamp: string | null,
  now: Date
): Date {
  const parsedMs = epochSecondsToMs(timestamp);
  return parsedMs === null ? now : new Date(parsedMs);
}

function epochSecondsToMs(timestamp: string | null): number | null {
  if (timestamp === null || !/^\d+$/.test(timestamp)) {
    return null;
  }
  const seconds = Number(timestamp);
  return Number.isSafeInteger(seconds) ? seconds * 1_000 : null;
}

function toIsoOrNull(timestamp: string | null): string | null {
  const parsedMs = epochSecondsToMs(timestamp);
  return parsedMs === null ? null : new Date(parsedMs).toISOString();
}
