import type { UdayFileSystem } from "@app/lib/api/file_system/uday_file_system";
import {
  isLLMVisionSupportedImageContentType,
  isReadableAsText,
  stripMimeParameters,
} from "@app/types/files";
import type { Result } from "@app/types/shared/result";
import {
  type ExtractionEligibleContentType,
  isOcrEligibleImageContentType,
  isTextExtractionSupportedContentType,
} from "@app/types/shared/text_extraction";
import { extname } from "path";
import type { Readable } from "stream";

// Files written into the sandbox mount carry no content-type label:
// Mountpoint-for-S3 uploads objects bare (no MIME inference, and the mount
// command passes no --content-type), so stat() defaults them to
// application/octet-stream. Every read-side consumer that gates on the
// label (files__cat vision, files__cat text, files__extract_text OCR)
// therefore refuses sandbox-written files. These helpers recover the type
// at read time — from the contents (magic bytes, decisive) with the file
// name (extension) as fallback for formats magic cannot pin down.

const HEAD_SNIFF_BYTES = 64;

/** Labels that carry no information about the file's actual format. */
const GENERIC_CONTENT_TYPES = new Set([
  // The backend's fallback for a fully-absent ContentType header (GCS parity).
  "application/octet-stream",
  // S3's STORED default when the writer supplies no type — what Mountpoint
  // objects actually carry (live-proven: HeadObject on the PO page scans
  // returns binary/octet-stream, the header is present, not absent).
  "binary/octet-stream",
  "",
]);

export function hasGenericContentTypeLabel(contentType: string): boolean {
  // MIME parameters carry no format information either — the gate layer
  // elsewhere (isReadableAsText) strips them the same way.
  return GENERIC_CONTENT_TYPES.has(stripMimeParameters(contentType));
}

interface MagicSignature {
  contentType: string;
  prefix: number[];
  /** Second field check for container formats (e.g. RIFF....WEBP). */
  extra?: (head: Buffer) => boolean;
}

const MAGIC_SIGNATURES: MagicSignature[] = [
  {
    contentType: "image/png",
    prefix: [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a],
  },
  { contentType: "image/jpeg", prefix: [0xff, 0xd8, 0xff] },
  {
    contentType: "image/gif",
    prefix: [...Buffer.from("GIF8", "ascii")],
  },
  {
    contentType: "image/webp",
    prefix: [...Buffer.from("RIFF", "ascii")],
    extra: (head) => head.subarray(8, 12).toString("ascii") === "WEBP",
  },
  { contentType: "image/bmp", prefix: [...Buffer.from("BM", "ascii")] },
  {
    contentType: "application/pdf",
    prefix: [...Buffer.from("%PDF-", "ascii")],
  },
  // Zip family (local / empty / spanned markers). OOXML files (docx/xlsx/
  // pptx) are zips — the extension guess refines those when it can.
  { contentType: "application/zip", prefix: [0x50, 0x4b, 0x03, 0x04] },
  { contentType: "application/zip", prefix: [0x50, 0x4b, 0x05, 0x06] },
  { contentType: "application/zip", prefix: [0x50, 0x4b, 0x07, 0x08] },
  { contentType: "application/gzip", prefix: [0x1f, 0x8b] },
];

/**
 * Best-effort content type from the file's first bytes, or null when no
 * known signature matches. A null return means "unidentified", never
 * "certainly text".
 */
export function sniffContentTypeFromHead(head: Buffer | null): string | null {
  if (!head) {
    return null;
  }

  for (const signature of MAGIC_SIGNATURES) {
    if (head.length < signature.prefix.length) {
      continue;
    }

    const matches = signature.prefix.every((byte, i) => head[i] === byte);
    if (matches && (!signature.extra || signature.extra(head))) {
      return signature.contentType;
    }
  }

  return null;
}

// Extension fallback: magic bytes are decisive for images and PDF, but a
// bare zip could be a docx/xlsx/pptx and text has no magic at all. Only
// consulted when the label is generic and the magic sniff came up empty.
// Entries carry only types a resolver can act on (text-readable for cat,
// extraction-eligible for extract_text) — no speculative entries.
const EXTENSION_CONTENT_TYPES: Record<string, string> = {
  ".bmp": "image/bmp",
  ".css": "text/css",
  ".csv": "text/csv",
  ".doc": "application/msword",
  ".docx":
    "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
  ".gif": "image/gif",
  ".htm": "text/html",
  ".html": "text/html",
  ".jpeg": "image/jpeg",
  ".jpg": "image/jpeg",
  ".js": "text/javascript",
  ".json": "application/json",
  ".log": "text/plain",
  ".md": "text/markdown",
  ".pdf": "application/pdf",
  ".png": "image/png",
  ".ppt": "application/vnd.ms-powerpoint",
  ".pptx":
    "application/vnd.openxmlformats-officedocument.presentationml.presentation",
  ".sh": "text/x-sh",
  ".ts": "text/typescript",
  ".tsv": "text/tsv",
  ".txt": "text/plain",
  ".webp": "image/webp",
  ".xls": "application/vnd.ms-excel",
  ".xlsx": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
  ".xml": "text/xml",
  ".yaml": "application/yaml",
  ".yml": "application/yaml",
};

export function guessContentTypeFromFileName(fileName: string): string | null {
  const ext = extname(fileName).toLowerCase();
  return EXTENSION_CONTENT_TYPES[ext] ?? null;
}

/**
 * file(1)-style textual heuristic: no NUL byte in the head. A null head
 * (read failure) is not text; an empty head is (an empty file reads as
 * "is empty", not as a binary refusal).
 */
export function headLooksLikeText(head: Buffer | null): boolean {
  if (!head) {
    return false;
  }
  return !head.includes(0);
}

/**
 * Reads at most {@link HEAD_SNIFF_BYTES} bytes from the file, destroying the
 * stream as soon as it has enough. Returns null on any read failure —
 * callers must treat null as "could not inspect", not as EOF.
 */
export async function readHeadBytes(
  fs: Pick<UdayFileSystem, "read">,
  path: string
): Promise<Buffer | null> {
  const readResult: Result<Readable | null, unknown> = await fs.read(path);
  if (readResult.isErr() || readResult.value === null) {
    return null;
  }

  const stream = readResult.value;
  return new Promise((resolve) => {
    const chunks: Buffer[] = [];
    let total = 0;
    let done = false;

    const finish = (head: Buffer | null) => {
      if (done) {
        return;
      }
      done = true;
      stream.destroy();
      resolve(head);
    };

    stream.on("data", (chunk: Buffer) => {
      chunks.push(chunk);
      total += chunk.byteLength;
      if (total >= HEAD_SNIFF_BYTES) {
        finish(Buffer.concat(chunks).subarray(0, HEAD_SNIFF_BYTES));
      }
    });
    stream.on("end", () => finish(Buffer.concat(chunks)));
    stream.on("error", () => finish(null));
  });
}

/** What files__cat should do with a file whose label carried no format. */
export type CatReadAction =
  | { kind: "vision-image"; contentType: string }
  | { kind: "text" }
  | { kind: "binary"; contentType: string };

/**
 * Resolves the cat action for a generically-labeled file. Magic bytes win
 * (a sniffed image becomes a vision block; a sniffed pdf/zip/gzip stays a
 * refusal, now honestly typed); otherwise the extension may prove the file
 * textual; otherwise the no-NUL heuristic; otherwise refuse as before.
 */
export function resolveCatReadAction({
  head,
  fileName,
}: {
  head: Buffer | null;
  fileName: string;
}): CatReadAction {
  const sniffed = sniffContentTypeFromHead(head);
  if (sniffed) {
    if (isLLMVisionSupportedImageContentType(sniffed)) {
      return { kind: "vision-image", contentType: sniffed };
    }
    return { kind: "binary", contentType: sniffed };
  }

  const extGuess = guessContentTypeFromFileName(fileName);
  if (extGuess && isReadableAsText(extGuess)) {
    return { kind: "text" };
  }

  if (headLooksLikeText(head)) {
    return { kind: "text" };
  }

  return { kind: "binary", contentType: "application/octet-stream" };
}

/**
 * The formats files__extract_text can process: the Tika office set plus
 * raster images via OCR (#534). Shared by the extract_text gate and the
 * sniff resolver so the eligibility definition exists exactly once. A type
 * guard (not a bare boolean) so gate-passed variables narrow for the
 * `TextExtraction.fromStream` contentType parameter downstream.
 */
export function isExtractionEligibleContentType(
  contentType: string
): contentType is ExtractionEligibleContentType {
  return (
    isTextExtractionSupportedContentType(contentType) ||
    isOcrEligibleImageContentType(contentType)
  );
}

/**
 * Returns the content type files__extract_text should run with for a
 * generically-labeled file, or null when neither contents nor name
 * identify an extraction-eligible format (Tika office set, or raster
 * images via OCR).
 */
export function resolveExtractionContentType({
  head,
  fileName,
}: {
  head: Buffer | null;
  fileName: string;
}): string | null {
  const sniffed = sniffContentTypeFromHead(head);
  if (sniffed && isExtractionEligibleContentType(sniffed)) {
    return sniffed;
  }

  const extGuess = guessContentTypeFromFileName(fileName);
  if (extGuess && isExtractionEligibleContentType(extGuess)) {
    return extGuess;
  }

  return null;
}
