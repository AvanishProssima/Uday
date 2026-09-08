import { Readable } from "stream";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { TABLE_PREFIX } from "../../files";

import type { TextExtraction } from "./index";

const logger = {
  error: () => {},
  info: () => {},
  trace: () => {},
  warn: () => {},
};

// This suite tests the REAL client, so it must load the actual module even
// under the default vitest config, where vite.setup.ts globally mocks
// @app/types/shared/text_extraction for the rest of the suite.
let TextExtractionClass: typeof TextExtraction;

beforeAll(async () => {
  ({ TextExtraction: TextExtractionClass } =
    await vi.importActual<typeof import("./index")>("./index"));
});

const EXTRACTION_URL = "http://tika.test:9998";

// Synthetic bodies mirroring the exact wire shapes captured from the
// production Tika 4.0.0 service during the #173 incident diagnosis. Only the
// formats are captured; the document content is synthetic.
const PDF_HTML_BODY = `<html xmlns="http://www.w3.org/1999/xhtml"><head><meta name="X-TIKA:Parsed-By" content="org.apache.tika.parser.pdf.PDFParser"/></head><body><div class="page"><p>SYNTHETIC FACTORY LIMITED</p><p>P.O.No.: 08231192103468 dated 07-DEC-23</p></div><div class="page"><p>Total order value: 100000 INR</p></div></body></html>`;

const PDF_PLAIN_TEXT_BODY =
  "\n\nSYNTHETIC FACTORY LIMITED P.O.No.: 08231192103468 dated 07-DEC-23";

const XLSX_HTML_BODY = `<html xmlns="http://www.w3.org/1999/xhtml"><head><meta name="X-TIKA:Parsed-By" content="org.apache.tika.parser.microsoft.ooxml.XSSFParser"/></head><body><h1>Sheet1</h1><table><tr><td>Item</td><td>Quantity</td></tr><tr><td>Bolt M8</td><td>100</td></tr></table></body></html>`;

interface RecordedRequest {
  url: string;
  headers: Record<string, string>;
}

// Stub the global fetch with a tiny Tika: every route is a (url) => Response.
// Returns the recorded requests so tests can assert the wire contract.
function stubTika(
  routes: (url: string) => Response | undefined
): RecordedRequest[] {
  const requests: RecordedRequest[] = [];
  const fetchMock = vi.fn(async (url: string, init: RequestInit) => {
    const headers = new Headers(init.headers);
    requests.push({
      url,
      headers: Object.fromEntries(headers.entries()),
    });
    const response = routes(url);
    if (!response) {
      throw new Error(`Unexpected fetch in test: ${url}`);
    }
    return response;
  });
  vi.stubGlobal("fetch", fetchMock);
  return requests;
}

function tikaResponse(body: string, contentType: string): Response {
  return new Response(body, {
    status: 200,
    headers: { "content-type": contentType },
  });
}

// Tika 4.0's base endpoint serves content-negotiated text/plain (the #173
// incident shape); the handler endpoints serve their named format.
function tika40Routes(overrides?: {
  htmlResponse?: Response;
}): (url: string) => Response | undefined {
  return (url: string) => {
    if (url === `${EXTRACTION_URL}/tika/`) {
      return tikaResponse(PDF_PLAIN_TEXT_BODY, "text/plain;charset=utf-8");
    }
    if (url === `${EXTRACTION_URL}/tika/html`) {
      return (
        overrides?.htmlResponse ??
        tikaResponse(PDF_HTML_BODY, "text/html;charset=utf-8")
      );
    }
    if (url === `${EXTRACTION_URL}/tika/text`) {
      return tikaResponse(PDF_PLAIN_TEXT_BODY, "text/plain;charset=utf-8");
    }
    return undefined;
  };
}

async function collectStream(stream: Readable): Promise<string> {
  let output = "";
  for await (const chunk of stream) {
    output += String(chunk);
  }
  return output;
}

function pdfStream(): Readable {
  return Readable.from([Buffer.from("synthetic pdf bytes")]);
}

function client(enableOcr: boolean): TextExtraction {
  return new TextExtractionClass(EXTRACTION_URL, { enableOcr, logger });
}

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("TextExtraction.fromStream", () => {
  describe("PDF (html handler)", () => {
    it("requests the /tika/html endpoint and emits page-prefixed text", async () => {
      const requests = stubTika(tika40Routes());

      const output = await collectStream(
        await client(true).fromStream(pdfStream(), "application/pdf")
      );

      // The extraction is non-empty and page-structured.
      expect(output).toContain("$pdfPage: 0");
      expect(output).toContain("SYNTHETIC FACTORY LIMITED");
      expect(output).toContain("$pdfPage: 1");
      expect(output).toContain("Total order value: 100000 INR");

      // Wire contract: the explicit HTML endpoint, never content negotiation
      // on the base /tika/ endpoint.
      expect(requests).toHaveLength(1);
      expect(requests[0]?.url).toBe(`${EXTRACTION_URL}/tika/html`);
      expect(requests[0]?.headers["content-type"]).toBe("application/pdf");
      expect(requests[0]?.headers["x-tika-pdfocrstrategy"]).toBe("auto");
      expect(requests[0]?.headers["x-tika-timeout-millis"]).toBe("300000");
    });

    it("sends the no_ocr strategy when OCR is disabled", async () => {
      const requests = stubTika(tika40Routes());

      await collectStream(
        await client(false).fromStream(pdfStream(), "application/pdf")
      );

      expect(requests[0]?.headers["x-tika-pdfocrstrategy"]).toBe("no_ocr");
    });

    it("throws on an unexpected response content type instead of emitting empty output", async () => {
      // Format drift scenario: the HTML endpoint stops serving HTML (the
      // silent-empty failure mode of #173 must be impossible).
      const requests = stubTika(
        tika40Routes({
          htmlResponse: tikaResponse(
            PDF_PLAIN_TEXT_BODY,
            "text/plain;charset=utf-8"
          ),
        })
      );

      await expect(
        client(true).fromStream(pdfStream(), "application/pdf")
      ).rejects.toThrow(/unexpected response content type.*text\/html/i);

      expect(requests).toHaveLength(1);
    });
  });

  describe("DOCX/DOC (text handler)", () => {
    it("requests the /tika/text endpoint and passes the plain text through unchanged", async () => {
      const requests = stubTika(tika40Routes());

      const output = await collectStream(
        await client(true).fromStream(
          Readable.from([Buffer.from("synthetic docx bytes")]),
          "application/vnd.openxmlformats-officedocument.wordprocessingml.document"
        )
      );

      expect(output).toBe(PDF_PLAIN_TEXT_BODY);
      expect(requests[0]?.url).toBe(`${EXTRACTION_URL}/tika/text`);
    });
  });

  describe("PPT legacy (html handler, no page prefix entry)", () => {
    it("emits slide text without an undefined page prefix", async () => {
      stubTika((url: string) => {
        if (url === `${EXTRACTION_URL}/tika/html`) {
          return tikaResponse(
            '<html xmlns="http://www.w3.org/1999/xhtml"><body><div class="slide-content"><p>Legacy slide text</p></div></body></html>',
            "text/html;charset=utf-8"
          );
        }
        return undefined;
      });

      const output = await collectStream(
        await client(true).fromStream(
          Readable.from([Buffer.from("synthetic ppt bytes")]),
          "application/vnd.ms-powerpoint"
        )
      );

      // application/vnd.ms-powerpoint has no pagePrefixesPerMimeType entry —
      // the fallback must be an empty prefix, not "undefined".
      expect(output).toContain("Legacy slide text");
      expect(output).not.toContain("undefined");
    });
  });

  describe("XLSX (csv transformer)", () => {
    it("requests the /tika/html endpoint and emits CSV-shaped output", async () => {
      stubTika((url: string) => {
        if (url === `${EXTRACTION_URL}/tika/html`) {
          return tikaResponse(XLSX_HTML_BODY, "text/html;charset=utf-8");
        }
        return undefined;
      });

      const output = await collectStream(
        await client(true).fromStream(
          Readable.from([Buffer.from("synthetic xlsx bytes")]),
          "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
        )
      );

      expect(output).toContain(`${TABLE_PREFIX}Sheet1`);
      expect(output).toContain("Item,Quantity");
      expect(output).toContain("Bolt M8,100");
    });
  });

  describe("HTTP errors", () => {
    it("maps a 422 to the too-large-or-complex error", async () => {
      stubTika(
        () =>
          new Response("Unprocessable Entity", {
            status: 422,
            statusText: "Unprocessable Entity",
          })
      );

      await expect(
        client(true).fromStream(pdfStream(), "application/pdf")
      ).rejects.toThrow(/too large or complex/i);
    });

    it("surfaces the status on other HTTP errors", async () => {
      stubTika(
        () =>
          new Response("boom", {
            status: 500,
            statusText: "Internal Server Error",
          })
      );

      await expect(
        client(true).fromStream(pdfStream(), "application/pdf")
      ).rejects.toThrow(/status 500 Internal Server Error/);
    });
  });
});
