import {
  type AllSupportedFileContentType,
  extensionsForContentType,
  getFileFormat,
  isAllSupportedFileContentType,
  isSupportedAudioContentType,
  isSupportedImageContentType,
  MAX_FILE_SIZES,
} from "@app/types/files";
import { assertNever } from "@app/types/shared/utils/assert_never";
import type { WhatsAppChatMediaKind } from "./chat_inbound";
import type { WhatsAppGraphApiError, WhatsAppGraphClient } from "./client";

/**
 * Inbound media, the DB-free half (ticket #462): resolving an inbound media
 * object's download URL, classifying it, and downloading the bytes inside
 * the URL's 5-minute lifetime. Storing the bytes as a conversation file is
 * the DB-backed half (`chat_media_store.ts`).
 *
 * Meta's rules (research §7.3, the live probe): `GET /{media_id}` answers a
 * URL valid for 5 minutes; the download needs the access token; a media id
 * lives 7 days. So a download that finds its URL expired re-resolves ONCE —
 * a delayed drain must not lose the file — and then fails honestly rather
 * than retrying forever.
 */

export type WhatsAppInboundMediaResolution =
  | {
      kind: "supported";
      contentType: AllSupportedFileContentType;
      fileName: string;
    }
  | { kind: "unsupported"; reason: "unsupported_type"; detail: string };

export type WhatsAppInboundMediaFetch =
  | {
      kind: "fetched";
      contentType: AllSupportedFileContentType;
      fileName: string;
      bytes: Buffer;
      sha256: string | null;
    }
  | {
      kind: "unsupported";
      reason: "unsupported_type" | "too_large";
      /** The MIME type concerned, for the honest notice and the log. */
      detail: string;
    }
  | { kind: "failed"; error: WhatsAppGraphApiError };

/** WhatsApp voice notes are OGG/Opus; assumed when Meta sends no MIME type. */
const VOICE_NOTE_DEFAULT_CONTENT_TYPE = "audio/ogg";

/**
 * Classify an inbound media object against what the platform can read.
 * `mimeType` may carry parameters ("audio/ogg; codecs=opus") — they are
 * dropped. An unreadable type is refused rather than stored as an opaque
 * blob the agent could not open.
 */
export function resolveInboundWhatsAppMedia({
  mediaKind,
  mimeType,
  filename,
}: {
  mediaKind: WhatsAppChatMediaKind;
  mimeType: string | null;
  filename: string | null;
}): WhatsAppInboundMediaResolution {
  const essence = mimeType?.split(";")[0]?.trim().toLowerCase() ?? "";
  switch (mediaKind) {
    case "voice_note": {
      const candidate =
        essence.length > 0 ? essence : VOICE_NOTE_DEFAULT_CONTENT_TYPE;
      if (!isSupportedAudioContentType(candidate)) {
        return {
          kind: "unsupported",
          reason: "unsupported_type",
          detail: candidate,
        };
      }
      return supported(
        candidate,
        filename ?? `voice-note${extensionOf(candidate)}`
      );
    }
    case "image": {
      if (!isSupportedImageContentType(essence)) {
        return {
          kind: "unsupported",
          reason: "unsupported_type",
          detail: essence,
        };
      }
      return supported(essence, filename ?? `photo${extensionOf(essence)}`);
    }
    case "document": {
      if (!isAllSupportedFileContentType(essence)) {
        return {
          kind: "unsupported",
          reason: "unsupported_type",
          detail: essence,
        };
      }
      return supported(essence, filename ?? `document${extensionOf(essence)}`);
    }
    default:
      return assertNever(mediaKind);
  }
}

function supported(
  contentType: AllSupportedFileContentType,
  fileName: string
): WhatsAppInboundMediaResolution {
  return { kind: "supported", contentType, fileName };
}

function extensionOf(contentType: AllSupportedFileContentType): string {
  return extensionsForContentType(contentType)[0] ?? "";
}

/** The platform's upload cap for a content type (by file category). */
export function maxBytesForContentType(contentType: string): number {
  const format = getFileFormat(contentType);
  return format ? MAX_FILE_SIZES[format.cat] : 0;
}

/**
 * Resolve, classify and download one inbound media object.
 *
 * Order matters: the type and the declared size are checked BEFORE anything
 * is downloaded, so an unreadable or oversized object costs no transfer.
 */
export async function fetchInboundWhatsAppMedia({
  client,
  media,
  mediaKind,
}: {
  client: WhatsAppGraphClient;
  media: { id: string; mimeType: string | null };
  mediaKind: WhatsAppChatMediaKind;
}): Promise<WhatsAppInboundMediaFetch> {
  let plan: {
    contentType: AllSupportedFileContentType;
    fileName: string;
    maxBytes: number;
  } | null = null;
  let lastError: WhatsAppGraphApiError | null = null;

  // Two passes: the second only happens when the first download failed (a
  // URL that expired in between) and uses a freshly resolved URL.
  for (let pass = 0; pass < 2; pass++) {
    const resolved = await client.getMediaUrl({ mediaId: media.id });
    if (resolved.isErr()) {
      return { kind: "failed", error: resolved.error };
    }
    const metadata = resolved.value;

    if (plan === null) {
      const resolution = resolveInboundWhatsAppMedia({
        mediaKind,
        mimeType: metadata.mimeType ?? media.mimeType,
        filename: metadata.filename,
      });
      if (resolution.kind === "unsupported") {
        return resolution;
      }
      const maxBytes = maxBytesForContentType(resolution.contentType);
      if (metadata.fileSize !== null && metadata.fileSize > maxBytes) {
        return {
          kind: "unsupported",
          reason: "too_large",
          detail: resolution.contentType,
        };
      }
      plan = { ...resolution, maxBytes };
    }

    const download = await client.downloadMedia({
      url: metadata.url,
      maxBytes: plan.maxBytes,
    });
    if (download.isOk()) {
      return {
        kind: "fetched",
        contentType: plan.contentType,
        fileName: plan.fileName,
        bytes: download.value.bytes,
        sha256: metadata.sha256,
      };
    }
    if (download.error.kind === "media_too_large") {
      return {
        kind: "unsupported",
        reason: "too_large",
        detail: plan.contentType,
      };
    }
    lastError = download.error;
  }
  if (lastError === null) {
    // Unreachable: the loop returns on every path that leaves it unset.
    throw new Error(
      "fetchInboundWhatsAppMedia ended without a download result"
    );
  }
  return { kind: "failed", error: lastError };
}
