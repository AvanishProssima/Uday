import { createHmac } from "node:crypto";
import type { Request, Response } from "express";
import { describe, expect, it } from "vitest";
import { makeWebhookWhatsAppBotAPIHandler } from "./webhook_whatsapp_bot";
import type { WhatsAppEventDedupeStore } from "./whatsapp_bot/dedupe";
import type { WhatsAppNormalizedEvent } from "./whatsapp_bot/events";

const APP_SECRET = "test-app-secret";
const VERIFY_TOKEN = "test-verify-token";

// A real-shape inbound text-message webhook payload. Field layout from the
// WhatsApp Cloud API webhooks reference (research.md §6.3), values matching
// what the live probe receiver observed (.scratch/whatsapp/probe). The
// `value` objects are hoisted to consts so tests compose fixtures without
// deep array indexing (tsgo runs with noUncheckedIndexedAccess).
const TEXT_MESSAGE_VALUE = {
  messaging_product: "whatsapp",
  metadata: {
    display_phone_number: "918233357741",
    phone_number_id: "109876543210987",
  },
  contacts: [{ profile: { name: "Ravi" }, wa_id: "919876543210" }],
  messages: [
    {
      from: "919876543210",
      // BSUID alongside wa_id — present on every real message the live probe
      // captured (.scratch/whatsapp/probe/evidence/webhook-events.jsonl);
      // spec #456 probe-amendment 5: store both identifiers from day one.
      from_user_id: "US.13491208655302741918",
      id: "wamid.HBgMOTE5ODY0NTMyMTQ5GoFODk0NDM5RkVBABIoMjQTZDk1NTQz",
      timestamp: "1749416383",
      type: "text",
      text: { body: "sent the GST certificate" },
    },
  ],
};

const TEXT_MESSAGE_PAYLOAD = {
  object: "whatsapp_business_account",
  entry: [
    {
      id: "102290129340398",
      changes: [{ field: "messages", value: TEXT_MESSAGE_VALUE }],
    },
  ],
};

const TEXT_MESSAGE_WAMID =
  "wamid.HBgMOTE5ODY0NTMyMTQ5GoFODk0NDM5RkVBABIoMjQTZDk1NTQz";

// Delivery-receipt payload: a failed send to a known-not-on-WhatsApp number
// (error 131026, research.md §9) — the receipt shape the send ledger and
// Verified Number flagging will consume (spec #456).
const STATUS_VALUE = {
  messaging_product: "whatsapp",
  metadata: {
    display_phone_number: "918233357741",
    phone_number_id: "109876543210987",
  },
  statuses: [
    {
      id: "wamid.HBgLMzRFGRkVDMkQ0NzVBABIoMjQ5MjE0RDQ4",
      status: "failed",
      timestamp: "1749416400",
      recipient_id: "919876543210",
      // BSUID + delivery pricing — the live probe captured recipient_user_id
      // and pricing on 18/19 real statuses; spec #456 probe-amendments 5–6
      // (store both identifiers from day one; the send ledger consumes
      // pricing directly).
      recipient_user_id: "IN.4285923475070628",
      pricing: {
        billable: true,
        pricing_model: "PMP",
        category: "utility",
        type: "free_customer_service",
        subtype: "free_tier",
      },
      errors: [
        {
          code: 131026,
          title: "Resource not found",
          message: "Re-engagement message",
        },
      ],
    },
  ],
};

const STATUS_PAYLOAD = {
  object: "whatsapp_business_account",
  entry: [
    {
      id: "102290129340398",
      changes: [{ field: "messages", value: STATUS_VALUE }],
    },
  ],
};

const STATUS_WAMID = "wamid.HBgLMzRFGRkVDMkQ0NzVBABIoMjQ5MjE0RDQ4";

// Inbound voice note (research.md §7.3): media arrives as an id + mime that
// must be fetched within 5 minutes — the event carries the media reference,
// not the bytes.
const AUDIO_MESSAGE_VALUE = {
  messaging_product: "whatsapp",
  metadata: {
    display_phone_number: "918233357741",
    phone_number_id: "109876543210987",
  },
  contacts: [{ profile: { name: "Ravi" }, wa_id: "919876543210" }],
  messages: [
    {
      from: "919876543210",
      id: "wamid.HBgMOTE5NzE4OTAyGoGPBDk1RkNFNkYBABIomTk0NTQz",
      timestamp: "1749416399",
      type: "audio",
      audio: {
        id: "1758411366",
        mime_type: "audio/ogg; codecs=opus",
        sha256: "6273bbd8d4e2f6e4bd7ba1763f5c1c0d",
      },
    },
  ],
};

const AUDIO_MESSAGE_PAYLOAD = {
  object: "whatsapp_business_account",
  entry: [
    {
      id: "102290129340398",
      changes: [{ field: "messages", value: AUDIO_MESSAGE_VALUE }],
    },
  ],
};

// A non-messages subscription field the app may also be subscribed to
// (template lifecycle): signed and authentic, but out of WA-2 scope.
const TEMPLATE_STATUS_PAYLOAD = {
  object: "whatsapp_business_account",
  entry: [
    {
      id: "102290129340398",
      changes: [
        {
          field: "message_template_status_update",
          value: {
            message_template_id: "1234567890",
            message_template_name: "task_reminder",
            event: "REJECTED",
            reason: "INCORRECT_CATEGORY",
          },
        },
      ],
    },
  ],
};

// Signs the way Meta does: HMAC-SHA256 over the raw body bytes with the app
// secret, hex-digested under the `sha256=` prefix (X-Hub-Signature-256).
function sign(appSecret: string, rawBody: string): string {
  return `sha256=${createHmac("sha256", appSecret).update(rawBody, "utf8").digest("hex")}`;
}

// In-memory test double of the dedupe store: Set semantics, first sighting
// wins — the contract the Redis store implements with SET NX EX.
function makeInMemoryDedupeStore(): WhatsAppEventDedupeStore {
  const seen = new Set<string>();
  return {
    async markSeen(eventId: string): Promise<boolean> {
      if (seen.has(eventId)) {
        return false;
      }
      seen.add(eventId);
      return true;
    },
  };
}

// The durable-capture double (ticket #460): the handler's production path
// records every emitted event durably; the lane's tests inject this memory
// store so the handler never resolves the DB-backed adapter.
function makeInMemoryDurableStore() {
  const recorded: WhatsAppNormalizedEvent[] = [];
  return {
    recorded,
    async record(event: WhatsAppNormalizedEvent) {
      recorded.push(event);
    },
    async claimPending() {
      return [];
    },
    async markForwarded() {},
    async recordForwardError() {},
    async sweepForwarded() {
      return 0;
    },
  };
}

function makeHandler(
  overrides: {
    appSecret?: string;
    verifyToken?: string;
    emit?: (event: WhatsAppNormalizedEvent) => void;
  } = {}
) {
  const emitted: WhatsAppNormalizedEvent[] = [];
  const durable = makeInMemoryDurableStore();
  const handler = makeWebhookWhatsAppBotAPIHandler({
    appSecret: APP_SECRET,
    verifyToken: VERIFY_TOKEN,
    dedupeStore: makeInMemoryDedupeStore(),
    durableStore: durable,
    emit: (event: WhatsAppNormalizedEvent) => {
      emitted.push(event);
    },
    ...overrides,
  });
  return { handler, emitted, durable };
}

// Minimal Express doubles: the handler only reads method/query/headers/body/
// rawBody and writes through status()/send()/end(). One contained cast each
// (test double standing in for the real objects).
function makeGetRequest(query: Record<string, unknown>): Request {
  return { method: "GET", query } as unknown as Request;
}

function makePostRequest(
  rawBody: string,
  headers: Record<string, string>
): Request {
  return {
    method: "POST",
    headers,
    body: JSON.parse(rawBody),
    rawBody: Buffer.from(rawBody, "utf8"),
  } as unknown as Request;
}

function makeResponse(): Response & { sentBody: unknown } {
  // Closure state instead of `this` so the double stays type-simple under
  // tsgo's strict settings; getters expose what the assertions read.
  const state: { statusCode?: number; sentBody?: unknown } = {};
  const double = {
    get statusCode() {
      return state.statusCode;
    },
    get sentBody() {
      return state.sentBody;
    },
    status(code: number) {
      state.statusCode = code;
      return double;
    },
    send(body?: unknown) {
      state.sentBody = body;
      return double;
    },
    end() {
      return double;
    },
  };
  return double as unknown as Response & { sentBody: unknown };
}

describe("webhookWhatsAppBotAPIHandler — GET verification handshake", () => {
  it("echoes hub.challenge for hub.mode=subscribe and the correct verify token", async () => {
    const { handler } = makeHandler();
    const res = makeResponse();
    await handler(
      makeGetRequest({
        "hub.mode": "subscribe",
        "hub.verify_token": VERIFY_TOKEN,
        "hub.challenge": "1234567890",
      }),
      res
    );
    expect(res.statusCode).toBe(200);
    expect(res.sentBody).toBe("1234567890");
  });

  it("rejects the wrong verify token with 403 (no challenge echo)", async () => {
    const { handler } = makeHandler();
    const res = makeResponse();
    await handler(
      makeGetRequest({
        "hub.mode": "subscribe",
        "hub.verify_token": "not-the-token",
        "hub.challenge": "1234567890",
      }),
      res
    );
    expect(res.statusCode).toBe(403);
    expect(res.sentBody).toBeUndefined();
  });

  it("rejects a missing hub.challenge with 403", async () => {
    const { handler } = makeHandler();
    const res = makeResponse();
    await handler(
      makeGetRequest({
        "hub.mode": "subscribe",
        "hub.verify_token": VERIFY_TOKEN,
      }),
      res
    );
    expect(res.statusCode).toBe(403);
  });
});

describe("webhookWhatsAppBotAPIHandler — POST signed ingestion", () => {
  it("accepts a validly signed message payload: 200 + one normalized message event", async () => {
    const { handler, emitted } = makeHandler();
    const raw = JSON.stringify(TEXT_MESSAGE_PAYLOAD);
    const res = makeResponse();
    await handler(
      makePostRequest(raw, {
        "x-hub-signature-256": sign(APP_SECRET, raw),
      }),
      res
    );
    expect(res.statusCode).toBe(200);
    expect(emitted).toEqual([
      {
        kind: "message",
        eventId: TEXT_MESSAGE_WAMID,
        phoneNumberId: "109876543210987",
        wamid: TEXT_MESSAGE_WAMID,
        waId: "919876543210",
        fromUserId: "US.13491208655302741918",
        type: "text",
        timestamp: "1749416383",
        profileName: "Ravi",
        text: "sent the GST certificate",
      },
    ]);
  });

  it("rejects a signature computed with the wrong secret: 401, nothing emitted", async () => {
    const { handler, emitted } = makeHandler();
    const raw = JSON.stringify(TEXT_MESSAGE_PAYLOAD);
    const res = makeResponse();
    await handler(
      makePostRequest(raw, {
        "x-hub-signature-256": sign("attacker-secret", raw),
      }),
      res
    );
    expect(res.statusCode).toBe(401);
    expect(emitted).toEqual([]);
  });

  it("rejects a valid signature over different bytes than the body: 401", async () => {
    const { handler } = makeHandler();
    const raw = JSON.stringify(TEXT_MESSAGE_PAYLOAD);
    const otherRaw = JSON.stringify({
      ...TEXT_MESSAGE_PAYLOAD,
      tampered: true,
    });
    const res = makeResponse();
    await handler(
      makePostRequest(raw, {
        "x-hub-signature-256": sign(APP_SECRET, otherRaw),
      }),
      res
    );
    expect(res.statusCode).toBe(401);
  });

  it("rejects a missing signature header: 401", async () => {
    const { handler, emitted } = makeHandler();
    const raw = JSON.stringify(TEXT_MESSAGE_PAYLOAD);
    const res = makeResponse();
    await handler(makePostRequest(raw, {}), res);
    expect(res.statusCode).toBe(401);
    expect(emitted).toEqual([]);
  });

  it("delivers a duplicate event id (byte-identical retry) exactly once downstream", async () => {
    const { handler, emitted } = makeHandler();
    const raw = JSON.stringify(TEXT_MESSAGE_PAYLOAD);
    const headers = { "x-hub-signature-256": sign(APP_SECRET, raw) };

    const first = makeResponse();
    await handler(makePostRequest(raw, headers), first);
    expect(first.statusCode).toBe(200);

    // Meta retries the SAME payload (same wamid) up to 7 days — still 200
    // (ack the retry) but the event must not be emitted twice.
    const retry = makeResponse();
    await handler(makePostRequest(raw, headers), retry);
    expect(retry.statusCode).toBe(200);
    expect(emitted).toHaveLength(1);
  });

  it("without an injected emit, the production path durably records every emitted event (ticket #460)", async () => {
    // No emit injected — the handler runs its production sink: durable
    // capture + log. The 200 must still answer, and the store must hold
    // exactly one record for the single event.
    const { handler, emitted, durable } = makeHandler({ emit: undefined });
    const raw = JSON.stringify(TEXT_MESSAGE_PAYLOAD);
    const res = makeResponse();
    await handler(
      makePostRequest(raw, { "x-hub-signature-256": sign(APP_SECRET, raw) }),
      res
    );
    expect(res.statusCode).toBe(200);
    expect(emitted).toEqual([]);
    expect(durable.recorded).toHaveLength(1);
    const first = durable.recorded[0];
    if (first) {
      expect(first.eventId).toBe(TEXT_MESSAGE_WAMID);
    }
  });
});

describe("webhookWhatsAppBotAPIHandler — event normalization coverage", () => {
  it("normalizes a failed delivery status: wamid, status, error code, recipient wa_id, phone-number id", async () => {
    const { handler, emitted } = makeHandler();
    const raw = JSON.stringify(STATUS_PAYLOAD);
    const res = makeResponse();
    await handler(
      makePostRequest(raw, { "x-hub-signature-256": sign(APP_SECRET, raw) }),
      res
    );
    expect(res.statusCode).toBe(200);
    expect(emitted).toEqual([
      {
        kind: "status",
        eventId: `${STATUS_WAMID}:failed:1749416400`,
        phoneNumberId: "109876543210987",
        wamid: STATUS_WAMID,
        waId: "919876543210",
        recipientUserId: "IN.4285923475070628",
        status: "failed",
        timestamp: "1749416400",
        pricing: { billable: true, pricingModel: "PMP", category: "utility" },
        errorCode: 131026,
        errorTitle: "Resource not found",
      },
    ]);
  });

  it("normalizes a delivered status in the same shape", async () => {
    const { handler, emitted } = makeHandler();
    const payload = {
      object: "whatsapp_business_account",
      entry: [
        {
          id: "102290129340398",
          changes: [
            {
              field: "messages",
              value: {
                ...STATUS_VALUE,
                statuses: [
                  {
                    id: STATUS_WAMID,
                    status: "delivered",
                    timestamp: "1749416390",
                    recipient_id: "919876543210",
                  },
                ],
              },
            },
          ],
        },
      ],
    };
    const raw = JSON.stringify(payload);
    const res = makeResponse();
    await handler(
      makePostRequest(raw, { "x-hub-signature-256": sign(APP_SECRET, raw) }),
      res
    );
    expect(res.statusCode).toBe(200);
    expect(emitted).toEqual([
      {
        kind: "status",
        eventId: `${STATUS_WAMID}:delivered:1749416390`,
        phoneNumberId: "109876543210987",
        wamid: STATUS_WAMID,
        waId: "919876543210",
        status: "delivered",
        timestamp: "1749416390",
      },
    ]);
  });

  it("carries the media id + mime for an inbound voice note", async () => {
    const { handler, emitted } = makeHandler();
    const raw = JSON.stringify(AUDIO_MESSAGE_PAYLOAD);
    const res = makeResponse();
    await handler(
      makePostRequest(raw, { "x-hub-signature-256": sign(APP_SECRET, raw) }),
      res
    );
    expect(res.statusCode).toBe(200);
    expect(emitted).toEqual([
      {
        kind: "message",
        eventId: "wamid.HBgMOTE5NzE4OTAyGoGPBDk1RkNFNkYBABIomTk0NTQz",
        phoneNumberId: "109876543210987",
        wamid: "wamid.HBgMOTE5NzE4OTAyGoGPBDk1RkNFNkYBABIomTk0NTQz",
        waId: "919876543210",
        type: "audio",
        timestamp: "1749416399",
        profileName: "Ravi",
        media: {
          id: "1758411366",
          mimeType: "audio/ogg; codecs=opus",
          sha256: "6273bbd8d4e2f6e4bd7ba1763f5c1c0d",
        },
      },
    ]);
  });

  it("surfaces a quick-reply button tap as the tapped label's text (ticket #462)", async () => {
    const { handler, emitted } = makeHandler();
    // Meta reports a tap on an in-session reply button as an `interactive`
    // message; the label the teammate tapped is `button_reply.title`.
    const raw = JSON.stringify({
      object: "whatsapp_business_account",
      entry: [
        {
          id: "102290129340398",
          changes: [
            {
              field: "messages",
              value: {
                ...TEXT_MESSAGE_VALUE,
                messages: [
                  {
                    from: "919876543210",
                    id: "wamid.HBgMOTE5NzE4OTAyGoGPBDk1RkNFNkYBABIomTk0NTQ0",
                    timestamp: "1749416405",
                    type: "interactive",
                    interactive: {
                      type: "button_reply",
                      button_reply: {
                        id: "tell_me_more",
                        title: "Tell me more",
                      },
                    },
                  },
                ],
              },
            },
          ],
        },
      ],
    });
    const res = makeResponse();
    await handler(
      makePostRequest(raw, { "x-hub-signature-256": sign(APP_SECRET, raw) }),
      res
    );
    expect(res.statusCode).toBe(200);
    expect(emitted).toEqual([
      {
        kind: "message",
        eventId: "wamid.HBgMOTE5NzE4OTAyGoGPBDk1RkNFNkYBABIomTk0NTQ0",
        phoneNumberId: "109876543210987",
        wamid: "wamid.HBgMOTE5NzE4OTAyGoGPBDk1RkNFNkYBABIomTk0NTQ0",
        waId: "919876543210",
        type: "interactive",
        timestamp: "1749416405",
        profileName: "Ravi",
        // The tap reads exactly as if the teammate had typed the label.
        text: "Tell me more",
      },
    ]);
  });

  it("emits message and status events from one batched payload, in payload order", async () => {
    const { handler, emitted } = makeHandler();
    const batched = {
      object: "whatsapp_business_account",
      entry: [
        {
          id: "102290129340398",
          changes: [
            {
              field: "messages",
              value: {
                ...TEXT_MESSAGE_VALUE,
                statuses: STATUS_VALUE.statuses,
              },
            },
          ],
        },
      ],
    };
    const raw = JSON.stringify(batched);
    const res = makeResponse();
    await handler(
      makePostRequest(raw, { "x-hub-signature-256": sign(APP_SECRET, raw) }),
      res
    );
    expect(res.statusCode).toBe(200);
    expect(emitted.map((e) => e.kind)).toEqual(["message", "status"]);
  });

  it("answers 200 with no events for a signed non-messages subscription field", async () => {
    const { handler, emitted } = makeHandler();
    const raw = JSON.stringify(TEMPLATE_STATUS_PAYLOAD);
    const res = makeResponse();
    await handler(
      makePostRequest(raw, { "x-hub-signature-256": sign(APP_SECRET, raw) }),
      res
    );
    // Authentic but out-of-scope: ack (Meta must not retry for 7 days) and
    // emit nothing.
    expect(res.statusCode).toBe(200);
    expect(emitted).toEqual([]);
  });

  it("refuses with 503 when no app secret is configured", async () => {
    const previousSecret = process.env.WHATSAPP_APP_SECRET;
    delete process.env.WHATSAPP_APP_SECRET;
    try {
      const { handler, emitted } = makeHandler({ appSecret: undefined });
      const raw = JSON.stringify(TEXT_MESSAGE_PAYLOAD);
      const res = makeResponse();
      await handler(
        makePostRequest(raw, {
          "x-hub-signature-256": sign(APP_SECRET, raw),
        }),
        res
      );
      expect(res.statusCode).toBe(503);
      expect(emitted).toEqual([]);
    } finally {
      if (previousSecret !== undefined) {
        process.env.WHATSAPP_APP_SECRET = previousSecret;
      }
    }
  });
});
