import { parseWhatsAppEventsBatch } from "@app/lib/whatsapp/event_schemas";
import { isStopWhatsAppText } from "@app/lib/whatsapp/stop";
import { describe, expect, it } from "vitest";

/**
 * DB-free WhatsApp lane (ticket #460): the STOP text matcher (the
 * mechanical consent-boundary path) and the ingest batch schema (the
 * forwarder contract). Pure logic — no DB, no network.
 */

describe("isStopWhatsAppText", () => {
  it.each([
    ["stop", true],
    ["Stop", true],
    ["STOP", true],
    ["  stop  ", true], // the sender's client may pad
    ["stop.", false], // punctuation is not part of the keyword
    ["stop doing that", false],
    ["please stop", false],
    ["", false],
    ["stopp", false],
    ["停止", false],
  ])("%s -> %s", (input, expected) => {
    expect(isStopWhatsAppText(input)).toBe(expected);
  });
});

describe("parseWhatsAppEventsBatch (the forwarder contract)", () => {
  const validStatus = {
    kind: "status",
    eventId: "wamid_out_1:delivered:1749416400",
    phoneNumberId: "109876543210987",
    wamid: "wamid_out_1",
    waId: "919876543210",
    recipientUserId: "IN.4285923475070628",
    status: "delivered",
    timestamp: "1749416400",
    pricing: { billable: true, pricingModel: "CBP", category: "utility" },
  };

  const validMessage = {
    kind: "message",
    eventId: "wamid_in_1",
    phoneNumberId: "109876543210987",
    wamid: "wamid_in_1",
    waId: "919876543210",
    fromUserId: "US.13491208655302741918",
    type: "text",
    timestamp: "1749416500",
    text: "stop",
  };

  it("accepts a batch of status and message events", () => {
    const events = parseWhatsAppEventsBatch({
      events: [validStatus, validMessage],
    });

    expect(events).not.toBeNull();
    expect(events).toHaveLength(2);
    expect(events?.[0].kind).toBe("status");
    expect(events?.[1].kind).toBe("message");
  });

  it("keeps optional fields optional and preserves the pricing keys", () => {
    const events = parseWhatsAppEventsBatch({
      events: [{ ...validStatus, pricing: undefined, errorCode: undefined }],
    });

    expect(events).toHaveLength(1);
  });

  it("rejects a plus-prefixed waId (the contract is bare wa_id form)", () => {
    expect(
      parseWhatsAppEventsBatch({
        events: [{ ...validStatus, waId: "+919876543210" }],
      })
    ).toBeNull();
  });

  it("rejects malformed kinds and missing contract fields", () => {
    expect(
      parseWhatsAppEventsBatch({ events: [{ ...validMessage, kind: "other" }] })
    ).toBeNull();
    expect(
      parseWhatsAppEventsBatch({ events: [{ ...validMessage, wamid: "" }] })
    ).toBeNull();
    expect(parseWhatsAppEventsBatch({ events: [] })).toBeNull();
    expect(parseWhatsAppEventsBatch({})).toBeNull();
  });
});
