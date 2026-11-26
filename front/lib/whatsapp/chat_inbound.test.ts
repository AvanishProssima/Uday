import type {
  WhatsAppInboundMessageEventType,
  WhatsAppNormalizedEventType,
} from "@app/types/whatsapp";
import { describe, expect, it } from "vitest";
import {
  classifyInboundWhatsAppMessage,
  parseWhatsAppEventTimestamp,
} from "./chat_inbound";

// The pure half of inbound routing (ticket #462): which inbound messages
// two-way chat understands, and when the message happened. No clock, no DB.

function inboundEvent(
  overrides: Partial<WhatsAppInboundMessageEventType> = {}
): WhatsAppInboundMessageEventType {
  return {
    kind: "message",
    eventId: "wamid.HBgMOTE5ODc2NTQzMjEwFgLRKSEyNjA1NTM4NzA0Fg",
    phoneNumberId: "106540352301",
    wamid: "wamid.HBgMOTE5ODc2NTQzMjEwFgLRKSEyNjA1NTM4NzA0Fg",
    waId: "919876543210",
    type: "text",
    timestamp: "1795341695",
    text: "sent the GST cert",
    ...overrides,
  };
}

describe("classifyInboundWhatsAppMessage", () => {
  it("takes a text message as text", () => {
    expect(classifyInboundWhatsAppMessage(inboundEvent())).toEqual({
      wamid: "wamid.HBgMOTE5ODc2NTQzMjEwFgLRKSEyNjA1NTM4NzA0Fg",
      waId: "919876543210",
      waBsuid: null,
      inboundAtISO: new Date(1_795_341_695_000).toISOString(),
      kind: "text",
      text: "sent the GST cert",
      media: null,
      mediaKind: null,
      unsupportedType: null,
    });
  });

  it("takes a quick-reply button tap (an interactive message) as its title text", () => {
    const classified = classifyInboundWhatsAppMessage(
      inboundEvent({ type: "interactive", text: "Tell me more" })
    );
    expect(classified?.kind).toBe("text");
    expect(classified?.text).toBe("Tell me more");
  });

  it("takes a voice note as audio media", () => {
    const classified = classifyInboundWhatsAppMessage(
      inboundEvent({
        type: "audio",
        text: undefined,
        media: {
          id: "1828607109004938",
          mimeType: "audio/ogg; codecs=opus",
          sha256: "zaZeb41u/huw7tpvrs1SCCxZJXL/7svxkkEyFRw4vLc=",
        },
      })
    );
    expect(classified).toEqual({
      wamid: expect.any(String),
      waId: "919876543210",
      waBsuid: null,
      inboundAtISO: expect.any(String),
      kind: "media",
      text: null,
      media: {
        id: "1828607109004938",
        mimeType: "audio/ogg; codecs=opus",
        sha256: "zaZeb41u/huw7tpvrs1SCCxZJXL/7svxkkEyFRw4vLc=",
      },
      mediaKind: "voice_note",
      unsupportedType: null,
    });
  });

  it("takes a photo as image media and carries its caption", () => {
    const classified = classifyInboundWhatsAppMessage(
      inboundEvent({
        type: "image",
        text: undefined,
        media: { id: "img_1", mimeType: "image/jpeg", caption: "The site" },
      })
    );
    expect(classified?.kind).toBe("media");
    expect(classified?.mediaKind).toBe("image");
    expect(classified?.text).toBe("The site");
  });

  it("takes a document as document media and carries its caption", () => {
    const classified = classifyInboundWhatsAppMessage(
      inboundEvent({
        type: "document",
        text: undefined,
        media: { id: "doc_1", mimeType: "application/pdf" },
      })
    );
    expect(classified?.kind).toBe("media");
    expect(classified?.mediaKind).toBe("document");
    expect(classified?.text).toBeNull();
  });

  it("marks every other type unsupported, naming the type for the honest notice", () => {
    for (const type of ["video", "sticker", "location", "contacts"]) {
      const classified = classifyInboundWhatsAppMessage(
        inboundEvent({ type, text: undefined })
      );
      expect(classified?.kind).toBe("unsupported");
      expect(classified?.unsupportedType).toBe(type);
    }
  });

  it("ignores a reaction — it carries no request, so nothing is answered (operator decision, 2026-11-25)", () => {
    const classified = classifyInboundWhatsAppMessage(
      inboundEvent({ type: "reaction", text: undefined })
    );
    expect(classified).toBeNull();
  });

  it("keeps a media message whose media reference is missing actionable — without naming a type chat cannot read", () => {
    for (const type of ["audio", "image", "document"]) {
      const classified = classifyInboundWhatsAppMessage(
        inboundEvent({ type, text: undefined })
      );
      // Actionable, so a bound teammate is told their attachment could not
      // be opened. The type is NOT named: voice notes, photos and documents
      // are supported — "Uday can't read image messages" would be false.
      expect(classified?.kind).toBe("unsupported");
      expect(classified?.unsupportedType).toBeNull();
    }
  });

  it("answers null for a text message that carries no text", () => {
    expect(
      classifyInboundWhatsAppMessage(inboundEvent({ text: undefined }))
    ).toBeNull();
  });

  it("leaves the time unknown when Meta's timestamp is missing (the router fills it)", () => {
    // The classifier has no clock: it reports "unknown" instead of guessing.
    const classified = classifyInboundWhatsAppMessage(
      inboundEvent({ timestamp: null })
    );
    expect(classified?.inboundAtISO).toBeNull();
    expect(
      classifyInboundWhatsAppMessage(inboundEvent({ timestamp: "soon" }))
        ?.inboundAtISO
    ).toBeNull();
  });

  it("accepts the shape the processor hands over (the normalized event union)", () => {
    const event: WhatsAppNormalizedEventType = inboundEvent();
    if (event.kind !== "message") {
      throw new Error("expected a message event");
    }
    expect(classifyInboundWhatsAppMessage(event)?.kind).toBe("text");
  });
});

describe("parseWhatsAppEventTimestamp", () => {
  const NOW = new Date(Date.UTC(2026, 10, 23, 12, 0, 0));

  it("reads Meta's epoch-SECONDS string", () => {
    expect(parseWhatsAppEventTimestamp("1795341695", NOW)).toEqual(
      new Date(1_795_341_695_000)
    );
  });

  it("falls back to now when the timestamp is absent", () => {
    expect(parseWhatsAppEventTimestamp(null, NOW)).toEqual(NOW);
  });

  it("falls back to now on a non-numeric timestamp rather than guessing", () => {
    expect(parseWhatsAppEventTimestamp("yesterday", NOW)).toEqual(NOW);
    expect(parseWhatsAppEventTimestamp("", NOW)).toEqual(NOW);
  });
});
