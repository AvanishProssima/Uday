import type { LoggerInterface } from "@uday-tt/client";
import { afterEach, describe, expect, it, vi } from "vitest";

import { TextExtraction } from "./index";

// Regression fixtures from the 2026-09-08 live wire capture against
// production Tika 4.0.0 (issue #180): the handler endpoints
// (/tika/html, /tika/text) are single-@Produces — they 406 any request whose
// Accept header demands a different media type (e.g. application/json, the
// ≤3.x JSON-envelope contract this client used to send) and serve their
// NATIVE type otherwise (html → text/html, text → text/plain).
const PDF_HTML_HANDLER_OUTPUT = `<html><head><meta name="pdf:PDFVersion" content="1.7"/></head><body>
<div class="page"><p>P.O. No 08231192103468</p><p>Vendor: ACME Supplies Pty Ltd</p></div>
<div class="page"><p>Total: $12,480.00 AUD</p><p>Payment terms: Net 30</p></div>
</body></html>`;

// Tika's HTML output for spreadsheets: <h1> sheet titles each head the
// table that follows them (the tag-mode selector shape).
const XLSX_HTML_HANDLER_OUTPUT = `<html><head><meta name="dc:title" content="orders.xlsx"/></head><body>
<h1>Orders</h1><table><tr><td>PO 123</td><td>$10.00</td></tr><tr><td>PO 124</td><td>$20.00</td></tr></table>
<h1>Returns</h1><table><tr><td>RMA 9</td><td>refunded</td></tr></table>
</body></html>`;

const DOCX_TEXT_HANDLER_OUTPUT = `Purchase order summary\nVendor contact: accounts@acme.example\n`;

function makeLogger(): LoggerInterface {
  return {
    error: vi.fn(),
    info: vi.fn(),
    trace: vi.fn(),
    warn: vi.fn(),
  };
}

type Tika40StubOptions = {
  html?: string;
  text?: string;
  // Force a 406 even for native-shape requests (a Tika that rejects).
  always406?: boolean;
};

// A fetch stub that behaves like production Tika 4.0.0: it rejects
// Accept-mismatched requests with 406 and serves each handler's native
// content type otherwise. `always406` simulates a server that refuses
// everything.
function tika40FetchStub(opts: Tika40StubOptions) {
  return vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const path = new URL(String(input)).pathname;
    const accept = new Headers(init?.headers).get("accept");

    if (path !== "/tika/html" && path !== "/tika/text") {
      throw new Error(`tika40FetchStub: unexpected request ${path}`);
    }

    if (opts.always406 || (accept && accept.includes("application/json"))) {
      return new Response("{}", {
        status: 406,
        statusText: "Not Acceptable",
      });
    }

    if (path === "/tika/html") {
      return new Response(opts.html ?? "", {
        status: 200,
        headers: { "content-type": "text/html" },
      });
    }
    return new Response(opts.text ?? "", {
      status: 200,
      headers: { "content-type": "text/plain" },
    });
  });
}

function makeClient() {
  return new TextExtraction("http://tika.test", {
    enableOcr: false,
    logger: makeLogger(),
  });
}

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("TextExtraction.fromBuffer against Tika 4.0 handler endpoints", () => {
  it("PDF (html handler): serves native text/html, parses into pages, and the request must not demand application/json (the 406 shape)", async () => {
    const fetchStub = tika40FetchStub({ html: PDF_HTML_HANDLER_OUTPUT });
    vi.stubGlobal("fetch", fetchStub);

    const res = await makeClient().fromBuffer(
      Buffer.from("%PDF-1.7 fake"),
      "application/pdf"
    );

    expect(res.isErr()).toBe(false);
    if (res.isOk()) {
      expect(res.value.length).toBe(2);
      expect(res.value[0]?.pageNumber).toBe(1);
      expect(res.value[0]?.content).toContain("08231192103468");
      expect(res.value[0]?.content).toContain("ACME Supplies");
      expect(res.value[1]?.content).toContain("Net 30");
    }

    // The wire contract: the request pinned the html handler endpoint and
    // did NOT send Accept: application/json (Tika 4.0 406s that shape).
    expect(fetchStub).toHaveBeenCalledTimes(1);
    const call = fetchStub.mock.calls.at(0);
    if (!call) {
      throw new Error("expected exactly one fetch call");
    }
    const [calledUrl, init] = call;
    expect(String(calledUrl)).toBe("http://tika.test/tika/html");
    const headers = new Headers(init?.headers);
    expect(headers.get("accept")).toBe(null);
    expect(headers.get("content-type")).toBe("application/pdf");
    expect(headers.get("x-tika-pdfocrstrategy")).toBe("no_ocr");
    expect(headers.get("x-tika-timeout-millis")).toBe("60000");
  });

  it("DOCX (text handler): native text/plain becomes a single non-empty page", async () => {
    const fetchStub = tika40FetchStub({ text: DOCX_TEXT_HANDLER_OUTPUT });
    vi.stubGlobal("fetch", fetchStub);

    const res = await makeClient().fromBuffer(
      Buffer.from("fake docx"),
      "application/vnd.openxmlformats-officedocument.wordprocessingml.document"
    );

    expect(res.isErr()).toBe(false);
    if (res.isOk()) {
      expect(res.value.length).toBe(1);
      expect(res.value[0]?.pageNumber).toBe(1);
      expect(res.value[0]?.content).toContain("Purchase order summary");
      expect(res.value[0]?.content).toContain("accounts@acme.example");
    }

    expect(fetchStub.mock.calls.at(0)?.[0]).toBe("http://tika.test/tika/text");
  });

  it("XLSX (html handler, tag selector): each <h1> sheet title starts a page carrying its table's text", async () => {
    const fetchStub = tika40FetchStub({ html: XLSX_HTML_HANDLER_OUTPUT });
    vi.stubGlobal("fetch", fetchStub);

    const res = await makeClient().fromBuffer(
      Buffer.from("fake xlsx"),
      "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
    );

    expect(res.isErr()).toBe(false);
    if (res.isOk()) {
      expect(res.value.length).toBe(2);
      expect(res.value[0]?.pageNumber).toBe(1);
      expect(res.value[0]?.content).toContain("Orders");
      expect(res.value[0]?.content).toContain("PO 123");
      expect(res.value[0]?.content).toContain("PO 124");
      expect(res.value[0]?.content).not.toContain("RMA 9");
      expect(res.value[1]?.pageNumber).toBe(2);
      expect(res.value[1]?.content).toContain("Returns");
      expect(res.value[1]?.content).toContain("RMA 9");
    }

    expect(fetchStub.mock.calls.at(0)?.[0]).toBe("http://tika.test/tika/html");
  });

  it("a handler response with the WRONG content type errors loudly (the historical silent-empty failure mode)", async () => {
    // /tika/html answering text/plain is exactly the shape that used to
    // produce silent zero-byte extractions (issue #173's front-side bug):
    // the body must never reach the HTML page parser.
    const fetchStub = vi.fn(async () => {
      return new Response("just text, no pages here", {
        status: 200,
        headers: { "content-type": "text/plain" },
      });
    });
    vi.stubGlobal("fetch", fetchStub);

    const res = await makeClient().fromBuffer(
      Buffer.from("%PDF-1.7 fake"),
      "application/pdf"
    );

    expect(res.isErr()).toBe(true);
    if (res.isErr()) {
      expect(res.error.message).toContain("unexpected response content type");
      expect(res.error.message).toContain("text/plain");
    }
  });

  it("an HTTP 406 surfaces as an explicit error", async () => {
    vi.stubGlobal("fetch", tika40FetchStub({ always406: true }));

    const res = await makeClient().fromBuffer(
      Buffer.from("%PDF-1.7 fake"),
      "application/pdf"
    );

    expect(res.isErr()).toBe(true);
    if (res.isErr()) {
      expect(res.error.message).toContain("406");
    }
  });

  it("whitespace-only extraction yields ZERO pages (the caller treats that as no_pages_extracted)", async () => {
    vi.stubGlobal("fetch", tika40FetchStub({ text: "   \n\n \t  " }));

    const res = await makeClient().fromBuffer(
      Buffer.from("fake docx"),
      "application/vnd.openxmlformats-officedocument.wordprocessingml.document"
    );

    expect(res.isOk()).toBe(true);
    if (res.isOk()) {
      expect(res.value.length).toBe(0);
    }
  });
});
