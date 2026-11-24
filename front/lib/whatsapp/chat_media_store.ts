import { processAndStoreFile } from "@app/lib/api/files/processing";
import type { Authenticator } from "@app/lib/auth";
import type { ConversationResource } from "@app/lib/resources/conversation_resource";
import { FileResource } from "@app/lib/resources/file_resource";
import logger from "@app/logger/logger";
import type { ContentFragmentInputWithFileIdType } from "@app/types/api/assistant";
import { isSupportedAudioContentType } from "@app/types/files";
import { Err, Ok, type Result } from "@app/types/shared/result";
import { normalizeError } from "@app/types/shared/utils/error_utils";
import { Readable } from "stream";
import type { WhatsAppChatMediaKind } from "./chat_inbound";
import type { WhatsAppInboundMediaFetch } from "./chat_media";

/**
 * Inbound media, the DB-backed half (ticket #462): a fetched voice note,
 * photo or document becomes a CONVERSATION FILE, exactly as a teammate
 * uploading it in the app would create one — so the agent reads it the way
 * it reads any attachment (the gmail `get_attachment` precedent, decision
 * #429).
 *
 * A voice note goes through the ordinary upload pipeline, which transcribes
 * audio and stores the transcript as the file's processed version. That
 * transcript is read back here ONCE for the consent boundary (probe finding
 * F5: a spoken STOP): the caller checks it and, if it is a STOP, revokes
 * consent instead of running the agent. When there is NO transcript (the
 * pipeline skips transcription in some configurations) this answers null and
 * the caller refuses the note — never forwards unchecked audio.
 */

export interface StoredInboundWhatsAppMedia {
  /** What the turn attaches to the conversation, ahead of the user message. */
  contentFragment: ContentFragmentInputWithFileIdType;
  /**
   * A voice note's transcript; null for photos and documents, and for a
   * voice note the pipeline could not (or was configured not to) transcribe.
   */
  transcript: string | null;
}

export async function storeInboundWhatsAppMedia({
  auth,
  conversation,
  fetched,
  mediaKind,
}: {
  auth: Authenticator;
  conversation: ConversationResource;
  fetched: Extract<WhatsAppInboundMediaFetch, { kind: "fetched" }>;
  mediaKind: WhatsAppChatMediaKind;
}): Promise<Result<StoredInboundWhatsAppMedia, Error>> {
  const workspace = auth.getNonNullableWorkspace();
  const file = await FileResource.makeNew({
    contentType: fetched.contentType,
    fileName: fetched.fileName,
    fileSize: fetched.bytes.byteLength,
    userId: auth.user()?.id,
    workspaceId: workspace.id,
    useCase: "conversation",
    useCaseMetadata: { conversationId: conversation.sId },
  });

  const stored = await processAndStoreFile(auth, {
    file,
    content: { type: "readable", value: Readable.from(fetched.bytes) },
  });
  if (stored.isErr()) {
    return new Err(new Error(stored.error.message));
  }

  const transcript = isSupportedAudioContentType(fetched.contentType)
    ? await readTranscript(auth, stored.value)
    : null;

  return new Ok({
    contentFragment: {
      title:
        mediaKind === "voice_note"
          ? "Voice note"
          : mediaKind === "image"
            ? "Photo"
            : fetched.fileName,
      url: stored.value.getPrivateUrl(auth),
      fileId: stored.value.sId,
    },
    transcript,
  });
}

/**
 * The file's processed version — the transcript the upload pipeline stored.
 * Answers null when there is none, for whatever reason: the pipeline skips
 * transcription by design (BYOK workspace, transcription turned off, no
 * managed key), or the read failed. Null is not an error here — the caller
 * decides what an untranscribed voice note means (the turn refuses it) — but
 * it is logged, because a spoken STOP could not be evaluated.
 */
async function readTranscript(
  auth: Authenticator,
  file: FileResource
): Promise<string | null> {
  try {
    const chunks: Buffer[] = [];
    for await (const chunk of file.getReadStream({
      auth,
      version: "processed",
    })) {
      chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
    }
    const text = Buffer.concat(chunks).toString("utf8").trim();
    // Not text (audio bytes decode with replacement characters): no transcript.
    const isText = text.length > 0 && !text.includes("\uFFFD");
    return isText ? text : null;
  } catch (err) {
    logger.warn(
      {
        workspaceId: auth.getNonNullableWorkspace().sId,
        fileId: file.sId,
        err: normalizeError(err),
      },
      "WhatsApp voice note: no transcript — STOP intent not evaluated"
    );
    return null;
  }
}
