//import { PassThrough, Transform } from "node:stream";

import { Readable } from "stream";

import type { LoggerInterface } from "../logger";
import { assertNever } from "../utils/assert_never";
import type { RequestInitWithDuplex } from "../utils/streams";
import { readableStreamToReadable } from "../utils/streams";
import { transformStream } from "./transform";
import { transformStreamToCSV } from "./transformToCSV";

export const pagePrefixesPerMimeType: Record<string, string> = {
  "application/pdf": "$pdfPage",
  "application/vnd.openxmlformats-officedocument.presentationml.presentation":
    "$slideNumber",
};

// All those content types are supported by the Tika server.
// Before adding a new content type, make sure to test it.
const supportedContentTypes = [
  "application/pdf",
  "application/msword",
  "application/vnd.ms-powerpoint",
  "application/vnd.openxmlformats-officedocument.presentationml.presentation",
  "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
  "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
  "application/vnd.ms-excel",
] as const;

type SupportedContentTypes = (typeof supportedContentTypes)[number];

// Raster image types the Tika server can OCR (Leptonica-supported inputs;
// SVG/ICO are excluded — vector/icon formats are rasterized upstream, not
// OCR-able). These are deliberately NOT in `supportedContentTypes`: that list
// gates every ingestion path (upload processing guard, Drive/Jira/Microsoft
// attachment readers), several of which run with `enableOcr: false` and would
// silently trade an honest "unsupported" error for empty text. Image OCR is
// opt-in per consumer — today the `files__extract_text` tool — via
// `isOcrEligibleImageContentType`. They carry no `contentTypeConfig` entry,
// so extraction uses the plain text handler with no transform.
const ocrEligibleImageContentTypes = [
  "image/png",
  "image/jpeg",
  "image/gif",
  "image/webp",
  "image/bmp",
] as const;

type OcrEligibleImageContentType =
  (typeof ocrEligibleImageContentTypes)[number];

export type ExtractionEligibleContentType =
  | SupportedContentTypes
  | OcrEligibleImageContentType;

export function isOcrEligibleImageContentType(
  contentType: string
): contentType is OcrEligibleImageContentType {
  return ocrEligibleImageContentTypes.includes(
    contentType as OcrEligibleImageContentType
  );
}

type Handler = "html" | "text";

type ContentTypeConfig = {
  [key in ExtractionEligibleContentType]?: {
    handler: Handler;
    transformer: "document" | "csv";
    selector: string;
  };
};

const contentTypeConfig: ContentTypeConfig = {
  "application/pdf": {
    handler: "html",
    selector: "page",
    transformer: "document",
  },
  "application/vnd.ms-powerpoint": {
    handler: "html",
    selector: "slide-content",
    transformer: "document",
  },
  "application/vnd.openxmlformats-officedocument.presentationml.presentation": {
    handler: "html",
    selector: "slide-content",
    transformer: "document",
  },
  "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet": {
    handler: "html",
    selector: "h1",
    transformer: "csv",
  },
  "application/vnd.ms-excel": {
    handler: "html",
    selector: "h1",
    transformer: "csv",
  },
};

export function isTextExtractionSupportedContentType(
  contentType: string
): contentType is SupportedContentTypes {
  return supportedContentTypes.includes(contentType as SupportedContentTypes);
}

const DEFAULT_HANDLER: Handler = "text";

const DEFAULT_TIMEOUT_IN_MS = 300000;

// The response content type each handler endpoint must serve. Tika decides
// the format by endpoint path (/tika/html, /tika/text), never by negotiation:
// the base /tika/ endpoint serves text/plain under Accept */* since Tika 4.0,
// which the HTML transform silently discards page-less — every extraction
// came back empty until this was pinned to the handler endpoints (#173).
const HANDLER_RESPONSE_CONTENT_TYPES: Record<Handler, string> = {
  html: "text/html",
  text: "text/plain",
};

// Collects an extraction stream into its full text output. The consumers that
// must verify non-emptiness before persisting (the extract_text tool, upload
// processing) buffer through this — an empty success is the #173 failure mode.
export async function collectExtractionOutput(
  stream: Readable
): Promise<Buffer> {
  const chunks: Buffer[] = [];
  for await (const chunk of stream) {
    chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
  }
  return Buffer.concat(chunks);
}

// Whitespace-only extraction output counts as no text: the transform streams
// emit nothing for a page-less document, and the text handler returns bare
// newlines for a text-less one.
export function isEmptyTextExtraction(output: Buffer): boolean {
  return output.toString("utf-8").trim().length === 0;
}

export class TextExtraction {
  constructor(
    readonly url: string,
    readonly options: {
      enableOcr: boolean;
      logger: LoggerInterface;
    }
  ) {}

  getAdditionalHeaders(): HeadersInit {
    return {
      "X-Tika-PDFOcrStrategy": this.options.enableOcr ? "auto" : "no_ocr",
      "X-Tika-Timeout-Millis": DEFAULT_TIMEOUT_IN_MS.toString(),
    };
  }

  // Method to extract text from a stream.
  async fromStream(
    fileStream: Readable,
    contentType: ExtractionEligibleContentType
  ): Promise<Readable> {
    const config = contentTypeConfig[contentType];
    const handler = config?.handler ?? DEFAULT_HANDLER;

    // eslint-disable-next-line no-restricted-globals
    const response = await fetch(`${this.url}/tika/${handler}`, {
      method: "PUT",
      headers: {
        "Content-Type": contentType,
        ...this.getAdditionalHeaders(),
      },
      body: Readable.toWeb(fileStream),
      duplex: "half",
      // Client-side timeout matching the Tika server-side timeout
      // (X-Tika-Timeout-Millis). Acts as a safety net if Tika hangs or is
      // unreachable.
      signal: AbortSignal.timeout(DEFAULT_TIMEOUT_IN_MS),
    } as RequestInitWithDuplex);

    if (!response.ok) {
      if (response.status === 422) {
        throw new Error(
          "Text extraction failed: the file could not be processed. It may contain elements that are too large or complex to extract text from (e.g. large embedded media)."
        );
      }
      throw new Error(
        `Text extraction failed with status ${response.status} ${response.statusText}`
      );
    }

    if (!response.body) {
      throw new Error("Response body is null");
    }

    const expectedContentType = HANDLER_RESPONSE_CONTENT_TYPES[handler];
    const responseContentType = response.headers.get("content-type") ?? "";
    const mediaType = responseContentType.split(";")[0].trim().toLowerCase();
    if (mediaType !== expectedContentType) {
      // A format mismatch here means the response would be parsed as the
      // wrong handler's output — historically the silently-empty-extraction
      // failure mode, so it must throw instead of reaching the transforms.
      throw new Error(
        `Text extraction failed: unexpected response content type "${responseContentType}" from the Tika ${handler} endpoint (expected "${expectedContentType}").`
      );
    }

    const responseStream = readableStreamToReadable(response.body);

    if (config) {
      const { transformer, selector } = config;
      switch (transformer) {
        case "document": {
          const prefix = pagePrefixesPerMimeType[contentType] ?? "";
          return transformStream(responseStream, prefix, selector);
        }
        case "csv": {
          return transformStreamToCSV(responseStream, selector);
        }
        default:
          assertNever(transformer);
      }
    }

    return responseStream;
  }
}
