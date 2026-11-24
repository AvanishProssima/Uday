import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  fetchInboundWhatsAppMedia,
  resolveInboundWhatsAppMedia,
} from "./chat_media";
import { WhatsAppGraphClient } from "./client";

// Inbound media (ticket #462): resolving the download URL, downloading
// inside its 5-minute lifetime (re-resolving once when it has expired), and
// classifying a voice note / photo / document. Request shapes against the
// stubbed Graph edge; the shapes are the live probe's (ticket #432).

const CONNECTION = {
  wabaId: "102290129340398",
  phoneNumberId: "106540352301",
  accessToken: "EAAG-test-access-token",
};

function makeClient() {
  return new WhatsAppGraphClient(CONNECTION, {
    featureEnabled: true,
    isStopListed: async () => false,
    monthlyCap: {
      limit: 1_000,
      currentCount: async () => 0,
      recordAcceptedSend: async () => undefined,
    },
  });
}

const MEDIA_ID = "1828607109004938";
const URL_A =
  "https://lookaside.fbsbx.com/whatsapp_business/attachments/?mid=1828607109004938&ext=1795341997";
const URL_B =
  "https://lookaside.fbsbx.com/whatsapp_business/attachments/?mid=1828607109004938&ext=1795342599";
const VOICE_META = {
  url: URL_A,
  mime_type: "audio/ogg; codecs=opus",
  sha256: "zaZeb41u/huw7tpvrs1SCCxZJXL/7svxkkEyFRw4vLc=",
  file_size: 3774,
  id: MEDIA_ID,
  messaging_product: "whatsapp",
};
const OGG_BYTES = new Uint8Array([0x4f, 0x67, 0x67, 0x53, 0x00, 0x02]);

function okJson(payload: unknown, status = 200) {
  return Response.json(payload, { status });
}

function bytesResponse(
  bytes: Uint8Array<ArrayBuffer>,
  contentType: string,
  status = 200
) {
  return new Response(bytes, {
    status,
    headers: { "content-type": contentType },
  });
}

const fetchMock = vi.fn();

beforeEach(() => {
  vi.stubGlobal("fetch", fetchMock);
});

afterEach(() => {
  vi.unstubAllGlobals();
  fetchMock.mockReset();
});

const VOICE_NOTE = {
  mediaKind: "voice_note",
  media: { id: MEDIA_ID, mimeType: "audio/ogg; codecs=opus" },
} as const;

describe("fetchInboundWhatsAppMedia", () => {
  it("resolves the URL, then downloads it with the access token", async () => {
    fetchMock
      .mockResolvedValueOnce(okJson(VOICE_META))
      .mockResolvedValueOnce(bytesResponse(OGG_BYTES, "audio/ogg"));

    const result = await fetchInboundWhatsAppMedia({
      client: makeClient(),
      ...VOICE_NOTE,
    });

    expect(result).toEqual({
      kind: "fetched",
      contentType: "audio/ogg",
      fileName: "voice-note.ogg",
      bytes: Buffer.from(OGG_BYTES),
      sha256: VOICE_META.sha256,
    });
    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(fetchMock.mock.calls[1]?.[0]).toBe(URL_A);
  });

  it("re-resolves the URL ONCE when the download finds it expired (5-minute lifetime)", async () => {
    fetchMock
      .mockResolvedValueOnce(okJson(VOICE_META))
      // The URL expired between resolving and downloading.
      .mockResolvedValueOnce(
        bytesResponse(new Uint8Array(new ArrayBuffer(0)), "text/plain", 404)
      )
      .mockResolvedValueOnce(okJson({ ...VOICE_META, url: URL_B }))
      .mockResolvedValueOnce(bytesResponse(OGG_BYTES, "audio/ogg"));

    const result = await fetchInboundWhatsAppMedia({
      client: makeClient(),
      ...VOICE_NOTE,
    });

    expect(result.kind).toBe("fetched");
    // Resolve, fail, re-resolve, succeed — and the retry used the FRESH url.
    expect(fetchMock).toHaveBeenCalledTimes(4);
    expect(fetchMock.mock.calls[1]?.[0]).toBe(URL_A);
    expect(fetchMock.mock.calls[3]?.[0]).toBe(URL_B);
  });

  it("fails honestly when the fresh URL is expired too (no endless retry)", async () => {
    fetchMock
      .mockResolvedValueOnce(okJson(VOICE_META))
      .mockResolvedValueOnce(
        bytesResponse(new Uint8Array(new ArrayBuffer(0)), "text/plain", 404)
      )
      .mockResolvedValueOnce(okJson({ ...VOICE_META, url: URL_B }))
      .mockResolvedValueOnce(
        bytesResponse(new Uint8Array(new ArrayBuffer(0)), "text/plain", 404)
      );

    const result = await fetchInboundWhatsAppMedia({
      client: makeClient(),
      ...VOICE_NOTE,
    });

    expect(result.kind).toBe("failed");
    expect(fetchMock).toHaveBeenCalledTimes(4);
  });

  it("does not download a media object whose URL cannot be resolved", async () => {
    fetchMock.mockResolvedValueOnce(okJson({ id: MEDIA_ID }));

    const result = await fetchInboundWhatsAppMedia({
      client: makeClient(),
      ...VOICE_NOTE,
    });

    expect(result.kind).toBe("failed");
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("refuses a type two-way chat cannot read BEFORE downloading anything", async () => {
    fetchMock.mockResolvedValueOnce(
      okJson({ ...VOICE_META, mime_type: "video/mp4" })
    );

    const result = await fetchInboundWhatsAppMedia({
      client: makeClient(),
      mediaKind: "voice_note",
      media: { id: MEDIA_ID, mimeType: null },
    });

    expect(result).toEqual({
      kind: "unsupported",
      reason: "unsupported_type",
      detail: "video/mp4",
    });
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("refuses a body over the platform's size cap for its type BEFORE downloading", async () => {
    fetchMock.mockResolvedValueOnce(
      okJson({ ...VOICE_META, file_size: 500 * 1024 * 1024 })
    );

    const result = await fetchInboundWhatsAppMedia({
      client: makeClient(),
      ...VOICE_NOTE,
    });

    expect(result).toEqual({
      kind: "unsupported",
      reason: "too_large",
      detail: "audio/ogg",
    });
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("names a document after Meta's filename and keeps its type", async () => {
    fetchMock
      .mockResolvedValueOnce(
        okJson({
          ...VOICE_META,
          mime_type: "application/pdf",
          file_size: 59097,
          filename: "GST certificate.pdf",
        })
      )
      .mockResolvedValueOnce(
        bytesResponse(
          new Uint8Array([0x25, 0x50, 0x44, 0x46]),
          "application/pdf"
        )
      );

    const result = await fetchInboundWhatsAppMedia({
      client: makeClient(),
      mediaKind: "document",
      media: { id: MEDIA_ID, mimeType: "application/pdf" },
    });

    expect(result).toEqual({
      kind: "fetched",
      contentType: "application/pdf",
      fileName: "GST certificate.pdf",
      bytes: Buffer.from([0x25, 0x50, 0x44, 0x46]),
      sha256: VOICE_META.sha256,
    });
  });
});

describe("resolveInboundWhatsAppMedia (pure classification)", () => {
  it("reads a voice note as OGG audio, dropping the codec parameter", () => {
    expect(
      resolveInboundWhatsAppMedia({
        mediaKind: "voice_note",
        mimeType: "audio/ogg; codecs=opus",
        filename: null,
      })
    ).toEqual({
      kind: "supported",
      contentType: "audio/ogg",
      fileName: "voice-note.ogg",
    });
  });

  it("assumes OGG for a voice note with no MIME type (that is what WhatsApp sends)", () => {
    expect(
      resolveInboundWhatsAppMedia({
        mediaKind: "voice_note",
        mimeType: null,
        filename: null,
      })
    ).toMatchObject({ kind: "supported", contentType: "audio/ogg" });
  });

  it("reads a JPEG photo as an image", () => {
    expect(
      resolveInboundWhatsAppMedia({
        mediaKind: "image",
        mimeType: "image/jpeg",
        filename: null,
      })
    ).toMatchObject({ kind: "supported", contentType: "image/jpeg" });
  });

  it("refuses a photo type the platform cannot display (HEIC is not in its image list)", () => {
    expect(
      resolveInboundWhatsAppMedia({
        mediaKind: "image",
        mimeType: "image/heic",
        filename: null,
      })
    ).toMatchObject({ kind: "unsupported", reason: "unsupported_type" });
  });

  it("refuses a document type the platform cannot read", () => {
    expect(
      resolveInboundWhatsAppMedia({
        mediaKind: "document",
        mimeType: "application/x-unknown-binary",
        filename: "thing.bin",
      })
    ).toMatchObject({ kind: "unsupported", reason: "unsupported_type" });
  });
});
