import type { LoggerInterface, Result } from "@dust-tt/client";
import { Err, Ok } from "@dust-tt/client";
import { Parser } from "htmlparser2";
import { Readable } from "stream";

import { withRetries } from "../retries";

interface PageContent {
  pageNumber: number;
  content: string;
}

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

type ContentTypeConfig = {
  [key in SupportedContentTypes]?: {
    handler: "html" | "text";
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

const DEFAULT_HANDLER = "text";
const DEFAULT_TIMEOUT_IN_MS = 60000;

// Tika 4.0's handler endpoints are single-@Produces: /tika/html serves
// text/html and /tika/text serves text/plain, and both 406 any Accept header
// demanding a different media type (the ≤3.x application/json envelope moved
// to /tika/json/{handler} with renamed keys — wire-verified 2026-09-08,
// issue #180). The format is therefore pinned by ENDPOINT PATH, never by
// content negotiation, and the response media type is validated against
// this map: a mismatch means the body would be parsed as the wrong handler's
// output — the silent-empty-extraction failure mode (issues #173/#180).
const HANDLER_RESPONSE_CONTENT_TYPES: Record<"html" | "text", string> = {
  html: "text/html",
  text: "text/plain",
};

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

  // Method to extract text from a buffer.
  async fromBuffer(
    fileBuffer: Buffer,
    contentType: SupportedContentTypes
  ): Promise<Result<PageContent[], Error>> {
    const response = await this.queryTika(fileBuffer, contentType);
    if (response.isErr()) {
      return response;
    }

    return this.processResponse(response.value, contentType);
  }

  // Query the Tika server and return the handler's native output.
  private async queryTika(
    fileBuffer: Buffer,
    contentType: SupportedContentTypes
  ): Promise<Result<string, Error>> {
    // Determine the handler type based on the content type.
    // The HTML handler preserves the structural information of the document
    // like page structure, etc. The text handler does not.
    const handler = contentTypeConfig[contentType]?.handler ?? DEFAULT_HANDLER;

    try {
      const response = await withRetries(
        this.options.logger,
        ({
          url,
          additionalHeaders,
          handler,
          contentType,
          fileBuffer,
        }: {
          url: string;
          additionalHeaders: HeadersInit;
          handler: "html" | "text";
          contentType: SupportedContentTypes;
          fileBuffer: Buffer;
        }) =>
          fetch(`${url}/tika/${handler}`, {
            method: "PUT",
            headers: {
              "Content-Type": contentType,
              ...additionalHeaders,
            },
            // Client-side timeout matching the Tika server-side timeout
            // (X-Tika-Timeout-Millis). Acts as a safety net if Tika hangs or
            // is unreachable.
            signal: AbortSignal.timeout(DEFAULT_TIMEOUT_IN_MS),
            // @ts-expect-error -- migration to tsgo
            body: fileBuffer,
          }),
        {
          retries: 3,
          delayBetweenRetriesMs: 1000,
        }
      )({
        url: this.url,
        additionalHeaders: this.getAdditionalHeaders(),
        handler,
        contentType,
        fileBuffer,
      });

      if (!response.ok) {
        return new Err(new Error(`HTTP error status: ${response.status}`));
      }

      const responseContentType = response.headers.get("content-type") ?? "";
      const mediaType = (responseContentType.split(";")[0] ?? "")
        .trim()
        .toLowerCase();
      const expectedContentType = HANDLER_RESPONSE_CONTENT_TYPES[handler];
      if (mediaType !== expectedContentType) {
        return new Err(
          new Error(
            `unexpected response content type "${responseContentType}" from the Tika ${handler} endpoint (expected "${expectedContentType}")`
          )
        );
      }

      return new Ok(await response.text());
    } catch (err) {
      this.options.logger.error({ error: err }, "Error while extracting text");

      const errorMessage =
        err instanceof Error ? err.message : "Unexpected error";

      return new Err(new Error(`Failed extracting text: ${errorMessage}`));
    }
  }

  // Process the extracted content and return an array of PageContent.
  private processResponse(
    content: string,
    contentType: SupportedContentTypes
  ): Promise<Result<PageContent[], Error>> {
    const pageSelector = contentTypeConfig[contentType]?.selector;
    if (pageSelector) {
      return this.processContentBySelector(content, pageSelector);
    }

    return this.processDefaultResponse(content);
  }

  // Generic function to process content using a page selector.
  private processContentBySelector(
    content: string,
    contentSelector: string
  ): Promise<Result<PageContent[], Error>> {
    const stream = Readable.from(content);

    // This logic extract the content of the page based on the selector.
    // We use a streaming parser to avoid loading the entire content in memory.
    return new Promise<Result<PageContent[], Error>>((resolve) => {
      const contentDivs: PageContent[] = [];
      let currentPageContent = "";
      let insidePage = false;
      let pageNumber = 0;
      let pageDepth = 0;

      const parser = new Parser(
        {
          onopentag(name, attribs) {
            // Check if the current tag is the page selector.
            // If it is, we are inside a page.
            // This assumes that we don't have nested pages.
            if (name === "div" && attribs.class === contentSelector) {
              insidePage = true;
              pageNumber++;
              currentPageContent = "";
              pageDepth = 1;
            } else if (insidePage) {
              // If we are inside a page, increment the page depth to handle nested divs.
              // This is required to know when we are done with the page.
              pageDepth++;
            }
          },
          ontext(text) {
            // If we are inside a page, append the text to the current page content.
            if (insidePage) {
              currentPageContent += text.trim() + " ";
            }
          },
          onclosetag() {
            // If we are inside a page, decrement the page depth.
            if (insidePage) {
              pageDepth--;
              // If the page depth is 0, we are done with the page.
              if (pageDepth === 0) {
                insidePage = false;
                if (currentPageContent.trim()) {
                  contentDivs.push({
                    pageNumber: pageNumber,
                    content: currentPageContent.trim(),
                  });
                }
                currentPageContent = "";
              }
            }
          },
          onerror(err) {
            return resolve(new Err(err));
          },
        },
        { decodeEntities: true }
      );

      stream.on("data", (chunk: Buffer) => {
        parser.write(chunk.toString());
      });

      stream.on("end", () => {
        parser.end();
        return resolve(new Ok(contentDivs));
      });

      stream.on("error", (err) => {
        return resolve(new Err(err));
      });
    });
  }

  // Process default response.
  private processDefaultResponse(
    content: string
  ): Promise<Result<PageContent[], Error>> {
    const trimmed = content.trim();

    // Whitespace-only output counts as no text: zero pages lets the caller
    // fail loud (its no_pages_extracted error) instead of ingesting an empty
    // document — mirrors front's isEmptyTextExtraction contract (#173).
    return Promise.resolve(
      trimmed ? new Ok([{ pageNumber: 1, content: trimmed }]) : new Ok([])
    );
  }
}
