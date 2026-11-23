import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  WHATSAPP_GRAPH_API_BASE_URL,
  WHATSAPP_GRAPH_API_VERSION,
  WhatsAppGraphClient,
} from "./client";

// The two-way chat additions to WA-1's client (ticket #462), as request
// shapes (the sandbox-STS precedent): mark-as-read + typing indicator, media
// URL resolution + download, and in-session quick-reply buttons. The
// mark-read/typing and media-metadata shapes are the ones the live probe
// validated (ticket #432, D4 + media-fetch legs); the interactive payload is
// the documented Cloud API shape and is NOT live-validated — which is why
// the reply layer falls back to plain text when it fails.

const CONNECTION = {
  wabaId: "102290129340398",
  phoneNumberId: "106540352301",
  accessToken: "EAAG-test-access-token",
};
const STORED_PHONE = "919876543210";
const INBOUND_WAMID = "wamid.HBgMOTE5ODc2NTQzMjEwFgLRKSEyNjA1NTM4NzA0Fg";

const MESSAGES_URL = `${WHATSAPP_GRAPH_API_BASE_URL}/${WHATSAPP_GRAPH_API_VERSION}/${CONNECTION.phoneNumberId}/messages`;

function okJson(payload: unknown, status = 200) {
  return Response.json(payload, { status });
}

function makeGates() {
  const recordAcceptedSend = vi.fn(async () => undefined);
  return {
    featureEnabled: true,
    isStopListed: vi.fn(async () => false),
    monthlyCap: {
      limit: 1_000,
      currentCount: vi.fn(async () => 0),
      recordAcceptedSend,
    },
  };
}

const fetchMock = vi.fn();

beforeEach(() => {
  vi.stubGlobal("fetch", fetchMock);
});

afterEach(() => {
  vi.unstubAllGlobals();
  fetchMock.mockReset();
});

function requestInit(index: number): RequestInit {
  const call = fetchMock.mock.calls[index];
  if (!call) {
    throw new Error(`fetch was not called at index ${index}`);
  }
  return call[1] ?? {};
}

function requestBody(index: number): Record<string, unknown> {
  const init = requestInit(index);
  if (typeof init.body !== "string") {
    throw new Error(`request ${index} has no string body`);
  }
  const parsed: unknown = JSON.parse(init.body);
  if (!isJsonRecord(parsed)) {
    throw new Error(`request ${index} body is not an object`);
  }
  return parsed;
}

/** A JSON-parsed value that is a plain object (a type guard: no cast). */
function isJsonRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function header(index: number, name: string): string | null {
  return new Headers(requestInit(index).headers).get(name);
}

describe("WhatsAppGraphClient.markReadWithTyping — request shape", () => {
  it("marks the inbound read AND shows the typing indicator in ONE call", async () => {
    fetchMock.mockResolvedValueOnce(okJson({ success: true }));
    const client = new WhatsAppGraphClient(CONNECTION, makeGates());

    const result = await client.markReadWithTyping({ wamid: INBOUND_WAMID });

    expect(result.isOk()).toBe(true);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(fetchMock.mock.calls[0]?.[0]).toBe(MESSAGES_URL);
    expect(requestInit(0).method).toBe("POST");
    expect(header(0, "Authorization")).toBe(`Bearer ${CONNECTION.accessToken}`);
    expect(requestBody(0)).toEqual({
      messaging_product: "whatsapp",
      status: "read",
      message_id: INBOUND_WAMID,
      typing_indicator: { type: "text" },
    });
  });

  it("is not a send: the monthly cap gate and the ledger are untouched", async () => {
    fetchMock.mockResolvedValueOnce(okJson({ success: true }));
    const gates = makeGates();
    const client = new WhatsAppGraphClient(CONNECTION, gates);

    await client.markReadWithTyping({ wamid: INBOUND_WAMID });

    expect(gates.monthlyCap.recordAcceptedSend).not.toHaveBeenCalled();
    expect(gates.monthlyCap.currentCount).not.toHaveBeenCalled();
  });

  it("surfaces a non-2xx answer as a typed Graph error", async () => {
    fetchMock.mockResolvedValueOnce(
      okJson(
        {
          error: {
            message: "Unsupported get request.",
            type: "OAuthException",
            code: 100,
          },
        },
        400
      )
    );
    const client = new WhatsAppGraphClient(CONNECTION, makeGates());

    const result = await client.markReadWithTyping({ wamid: INBOUND_WAMID });

    expect(result.isErr()).toBe(true);
    if (result.isOk()) {
      return;
    }
    // The client's typed-error contract for POSTs: the Graph failure rides
    // inside a graph_api_error.
    expect(result.error.kind).toBe("graph_api_error");
    if (result.error.kind === "graph_api_error") {
      expect(result.error.graphError.kind).toBe("unknown_graph_error");
      expect(result.error.graphError.code).toBe(100);
      expect(result.error.graphError.httpStatus).toBe(400);
    } else {
      expect.unreachable("expected a graph_api_error");
    }
  });

  it("does nothing while the workspace flag is OFF", async () => {
    const client = new WhatsAppGraphClient(CONNECTION, {
      ...makeGates(),
      featureEnabled: false,
    });

    const result = await client.markReadWithTyping({ wamid: INBOUND_WAMID });

    expect(result.isErr()).toBe(true);
    if (result.isErr()) {
      expect(result.error.kind).toBe("feature_disabled");
    }
    expect(fetchMock).not.toHaveBeenCalled();
  });
});

const MEDIA_ID = "1828607109004938";
const MEDIA_URL =
  "https://lookaside.fbsbx.com/whatsapp_business/attachments/?mid=1828607109004938&source=webhook";

describe("WhatsAppGraphClient.getMediaUrl — request shape", () => {
  it("GETs the media id and returns the resolved URL with its metadata", async () => {
    fetchMock.mockResolvedValueOnce(
      okJson({
        url: MEDIA_URL,
        mime_type: "audio/ogg; codecs=opus",
        sha256: "zaZeb41u/huw7tpvrs1SCCxZJXL/7svxkkEyFRw4vLc=",
        file_size: 3774,
        id: MEDIA_ID,
        messaging_product: "whatsapp",
        filename: "note.ogg",
      })
    );
    const client = new WhatsAppGraphClient(CONNECTION, makeGates());

    const result = await client.getMediaUrl({ mediaId: MEDIA_ID });

    expect(result.isOk()).toBe(true);
    if (result.isErr()) {
      return;
    }
    expect(result.value).toEqual({
      url: MEDIA_URL,
      mimeType: "audio/ogg; codecs=opus",
      sha256: "zaZeb41u/huw7tpvrs1SCCxZJXL/7svxkkEyFRw4vLc=",
      fileSize: 3774,
      filename: "note.ogg",
    });
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(fetchMock.mock.calls[0]?.[0]).toBe(
      `${WHATSAPP_GRAPH_API_BASE_URL}/${WHATSAPP_GRAPH_API_VERSION}/${MEDIA_ID}`
    );
    expect(requestInit(0).method).toBe("GET");
    expect(header(0, "Authorization")).toBe(`Bearer ${CONNECTION.accessToken}`);
  });

  it("answers a typed error when the payload carries no URL", async () => {
    fetchMock.mockResolvedValueOnce(okJson({ id: MEDIA_ID }));
    const client = new WhatsAppGraphClient(CONNECTION, makeGates());

    const result = await client.getMediaUrl({ mediaId: MEDIA_ID });

    expect(result.isErr()).toBe(true);
    if (result.isErr()) {
      expect(result.error.kind).toBe("unknown_graph_error");
    }
  });
});

describe("WhatsAppGraphClient.downloadMedia — request shape", () => {
  it("GETs the URL with the access token header (the download requires it)", async () => {
    const bytes = new Uint8Array([0x4f, 0x67, 0x67, 0x53, 0x00, 0x02]);
    fetchMock.mockResolvedValueOnce(
      new Response(bytes, {
        status: 200,
        headers: { "content-type": "audio/ogg" },
      })
    );
    const client = new WhatsAppGraphClient(CONNECTION, makeGates());

    const result = await client.downloadMedia({ url: MEDIA_URL });

    expect(result.isOk()).toBe(true);
    if (result.isErr()) {
      return;
    }
    expect([...result.value.bytes]).toEqual([
      0x4f, 0x67, 0x67, 0x53, 0x00, 0x02,
    ]);
    expect(result.value.contentType).toBe("audio/ogg");
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(fetchMock.mock.calls[0]?.[0]).toBe(MEDIA_URL);
    expect(requestInit(0).method).toBe("GET");
    expect(header(0, "Authorization")).toBe(`Bearer ${CONNECTION.accessToken}`);
  });

  it("answers a typed error (with the HTTP status) on a non-2xx download", async () => {
    fetchMock.mockResolvedValueOnce(new Response("not found", { status: 404 }));
    const client = new WhatsAppGraphClient(CONNECTION, makeGates());

    const result = await client.downloadMedia({ url: MEDIA_URL });

    expect(result.isErr()).toBe(true);
    if (result.isErr()) {
      expect(result.error.kind).toBe("unknown_graph_error");
      expect(result.error.httpStatus).toBe(404);
    }
  });

  it("refuses a body over the caller's byte cap from Content-Length, before reading it", async () => {
    const response = new Response(new Uint8Array([0x4f]), {
      status: 200,
      headers: {
        "content-type": "audio/ogg",
        "content-length": String(16 * 1024 * 1024 + 1),
      },
    });
    // The claim is "the body is never read" — so watch the read itself, not
    // stream callbacks (a ReadableStream may pull to fill its queue).
    const readBody = vi.spyOn(response, "arrayBuffer");
    fetchMock.mockResolvedValueOnce(response);
    const client = new WhatsAppGraphClient(CONNECTION, makeGates());

    const result = await client.downloadMedia({
      url: MEDIA_URL,
      maxBytes: 16 * 1024 * 1024,
    });

    expect(result.isErr()).toBe(true);
    if (result.isErr()) {
      expect(result.error.kind).toBe("media_too_large");
    }
    expect(readBody).not.toHaveBeenCalled();
  });
});

describe("WhatsAppGraphClient.sendInteractiveButtonsMessage — request shape", () => {
  it("POSTs an in-session button message with reply buttons and records the accepted send", async () => {
    fetchMock.mockResolvedValueOnce(
      okJson({ messages: [{ id: "wamid.outbound_1" }] })
    );
    const gates = makeGates();
    const client = new WhatsAppGraphClient(CONNECTION, gates);

    const result = await client.sendInteractiveButtonsMessage({
      to: STORED_PHONE,
      body: "Here is the summary.",
      buttons: [
        { id: "thanks", title: "Thanks" },
        { id: "more", title: "Tell me more" },
        { id: "next", title: "Next steps" },
      ],
    });

    expect(result.isOk()).toBe(true);
    if (result.isErr()) {
      return;
    }
    expect(result.value.wamid).toBe("wamid.outbound_1");
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(fetchMock.mock.calls[0]?.[0]).toBe(MESSAGES_URL);
    expect(requestBody(0)).toEqual({
      messaging_product: "whatsapp",
      to: "+919876543210",
      type: "interactive",
      interactive: {
        type: "button",
        body: { text: "Here is the summary." },
        action: {
          buttons: [
            { type: "reply", reply: { id: "thanks", title: "Thanks" } },
            { type: "reply", reply: { id: "more", title: "Tell me more" } },
            { type: "reply", reply: { id: "next", title: "Next steps" } },
          ],
        },
      },
    });
    // A quick-reply row IS a message: it rides the cap and the ledger.
    expect(gates.monthlyCap.recordAcceptedSend).toHaveBeenCalledTimes(1);
  });

  it("refuses a fourth button locally, with NO HTTP call", async () => {
    const client = new WhatsAppGraphClient(CONNECTION, makeGates());

    const result = await client.sendInteractiveButtonsMessage({
      to: STORED_PHONE,
      body: "Four is a crowd",
      buttons: [
        { id: "a", title: "A" },
        { id: "b", title: "B" },
        { id: "c", title: "C" },
        { id: "d", title: "D" },
      ],
    });

    expect(result.isErr()).toBe(true);
    if (result.isErr()) {
      expect(result.error.kind).toBe("invalid_interactive_message");
    }
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("refuses a button title over 20 characters locally, with NO HTTP call", async () => {
    const client = new WhatsAppGraphClient(CONNECTION, makeGates());

    const result = await client.sendInteractiveButtonsMessage({
      to: STORED_PHONE,
      body: "Too long",
      buttons: [{ id: "x", title: "This label is much too long" }],
    });

    expect(result.isErr()).toBe(true);
    if (result.isErr()) {
      expect(result.error.kind).toBe("invalid_interactive_message");
    }
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("refuses an empty body locally, with NO HTTP call", async () => {
    const client = new WhatsAppGraphClient(CONNECTION, makeGates());

    const result = await client.sendInteractiveButtonsMessage({
      to: STORED_PHONE,
      body: "   ",
      buttons: [{ id: "x", title: "OK" }],
    });

    expect(result.isErr()).toBe(true);
    if (result.isErr()) {
      expect(result.error.kind).toBe("invalid_interactive_message");
    }
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("still rides the STOP gate before any HTTP call", async () => {
    const client = new WhatsAppGraphClient(CONNECTION, {
      ...makeGates(),
      isStopListed: vi.fn(async () => true),
    });

    const result = await client.sendInteractiveButtonsMessage({
      to: STORED_PHONE,
      body: "hello",
      buttons: [{ id: "x", title: "OK" }],
    });

    expect(result.isErr()).toBe(true);
    if (result.isErr()) {
      expect(result.error.kind).toBe("stop_listed");
    }
    expect(fetchMock).not.toHaveBeenCalled();
  });
});
