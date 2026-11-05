import {
  browseUrls,
  isBrowseScrapeSuccessResponse,
  performPreBrowseChecks,
  resolveBrowseProvider,
} from "@app/lib/utils/webbrowse";
import { Err, Ok } from "@app/types/shared/result";
import { beforeEach, describe, expect, it, vi } from "vitest";

// Managed credentials are read at module load; vi.hoisted runs before the
// static import above is initialized, so the providers find test keys.
vi.hoisted(() => {
  process.env.UDAY_MANAGED_FIRECRAWL_API_KEY = "test-firecrawl-key";
  process.env.UDAY_MANAGED_BROWSERLESS_API_KEY = "test-browserless-key";
});

// The egress layer is mocked so pre-checks (HEAD/GET) and provider calls
// never hit the network.
const untrustedFetchMock = vi.hoisted(() => vi.fn());
vi.mock("@app/lib/egress/server", async (importOriginal) => {
  const actual =
    await importOriginal<typeof import("@app/lib/egress/server")>();
  return { ...actual, untrustedFetch: untrustedFetchMock };
});

const clientFetchMock = vi.hoisted(() => vi.fn());
vi.mock("@app/lib/egress/client", async (importOriginal) => {
  const actual =
    await importOriginal<typeof import("@app/lib/egress/client")>();
  return { ...actual, clientFetch: clientFetchMock };
});

// PDF short-circuit extraction is fully mocked: the Tika round trip is not
// under test here, and loading the real module would drag the DB-backed
// resource graph into this DB-free suite (storage config reads
// FRONT_DATABASE_URI at import time).
const extractTextFromBufferMock = vi.hoisted(() => vi.fn());
vi.mock(
  "@app/lib/actions/mcp_internal_actions/utils/attachment_processing",
  () => ({
    extractTextFromBuffer: extractTextFromBufferMock,
  })
);

// The Firecrawl SDK is mocked so dispatch tests prove wiring without network.
const scrapeUrlMock = vi.hoisted(() => vi.fn());
vi.mock("@mendable/firecrawl-js", () => {
  class FirecrawlError extends Error {
    statusCode?: number;
  }
  class FirecrawlApp {
    scrapeUrl = scrapeUrlMock;
  }
  return { default: FirecrawlApp, FirecrawlError };
});

const fakeResponse = ({
  ok = true,
  status = 200,
  contentType = null,
  contentLength = null,
  body = null,
  json = null,
}: {
  ok?: boolean;
  status?: number;
  contentType?: string | null;
  contentLength?: string | null;
  body?: ArrayBuffer | null;
  json?: unknown;
}) => ({
  ok,
  status,
  headers: {
    get: (name: string) =>
      name === "content-type"
        ? contentType
        : name === "content-length"
          ? contentLength
          : null,
  },
  arrayBuffer: async () => body ?? new ArrayBuffer(0),
  json: async () => json,
});

describe("resolveBrowseProvider", () => {
  // Mirrors the workspace allowlist predicate the handler injects; kept
  // local so this suite stays DB-free and independent of lib/api/workspace
  // (whose import graph reads FRONT_DATABASE_URI at module load). The real
  // allowlist cannot drift from this union unnoticed: WEB_BROWSE_PROVIDERS
  // feeds WebBrowseProvider, which the exhaustive dispatch switch in
  // browseUrls and resolveBrowseProvider's return type both compile against
  // (assertNever) — adding/removing a provider is a compile error until
  // every site agrees.
  const isProvider = (
    v: unknown
  ): v is "browserless" | "exa" | "firecrawl" | "spider" =>
    v === "browserless" || v === "exa" || v === "firecrawl" || v === "spider";

  const resolve = (args: {
    rawBrowseProvider: unknown;
    isFirecrawlDisabled?: boolean;
    isBrowserlessDisabled?: boolean;
    hasBrowserlessCredentials?: boolean;
  }) =>
    resolveBrowseProvider({
      isValidProvider: isProvider,
      isFirecrawlDisabled: args.isFirecrawlDisabled ?? false,
      isBrowserlessDisabled: args.isBrowserlessDisabled ?? false,
      hasBrowserlessCredentials: args.hasBrowserlessCredentials ?? false,
      rawBrowseProvider: args.rawBrowseProvider,
    });

  it("keeps a valid workspace override regardless of keys or kill-switches", () => {
    for (const provider of [
      "browserless",
      "exa",
      "firecrawl",
      "spider",
    ] as const) {
      expect(
        resolve({
          rawBrowseProvider: provider,
          isFirecrawlDisabled: true,
          isBrowserlessDisabled: true,
          hasBrowserlessCredentials: true,
        })
      ).toEqual({ provider, invalidOverride: false });
    }
  });

  it("selects browserless when its key is present and it is not kill-switched", () => {
    expect(
      resolve({
        rawBrowseProvider: undefined,
        hasBrowserlessCredentials: true,
      })
    ).toEqual({ provider: "browserless", invalidOverride: false });
  });

  it("skips browserless when kill-switched, falling back to the historical chain", () => {
    expect(
      resolve({
        rawBrowseProvider: undefined,
        isBrowserlessDisabled: true,
        hasBrowserlessCredentials: true,
      })
    ).toEqual({ provider: "firecrawl", invalidOverride: false });
    expect(
      resolve({
        rawBrowseProvider: undefined,
        isBrowserlessDisabled: true,
        isFirecrawlDisabled: true,
        hasBrowserlessCredentials: true,
      })
    ).toEqual({ provider: "spider", invalidOverride: false });
  });

  it("preserves the historical defaults when no browserless key is configured", () => {
    expect(resolve({ rawBrowseProvider: undefined })).toEqual({
      provider: "firecrawl",
      invalidOverride: false,
    });
    expect(
      resolve({ rawBrowseProvider: undefined, isFirecrawlDisabled: true })
    ).toEqual({ provider: "spider", invalidOverride: false });
  });

  it("ignores an invalid override, flagging it for the caller to warn", () => {
    expect(resolve({ rawBrowseProvider: "alta-vista" })).toEqual({
      provider: "firecrawl",
      invalidOverride: true,
    });
    expect(
      resolve({
        rawBrowseProvider: "alta-vista",
        hasBrowserlessCredentials: true,
      })
    ).toEqual({ provider: "browserless", invalidOverride: true });
  });
});

describe("performPreBrowseChecks", () => {
  beforeEach(() => {
    untrustedFetchMock.mockReset();
    extractTextFromBufferMock.mockReset();
  });

  it("returns null for regular HTML pages so the provider handles them", async () => {
    untrustedFetchMock.mockResolvedValue(
      fakeResponse({ contentType: "text/html; charset=utf-8" })
    );

    expect(await performPreBrowseChecks("https://example.com/page")).toBeNull();
  });

  it("fails closed when the HEAD probe itself fails (historical behavior)", async () => {
    untrustedFetchMock.mockRejectedValue(new Error("boom"));

    const result = await performPreBrowseChecks("https://example.com/page");
    expect(result).not.toBeNull();
    expect(isBrowseScrapeSuccessResponse(result!)).toBe(false);
    if (result && !isBrowseScrapeSuccessResponse(result)) {
      expect(result.error).toContain("Unable to check url's content type");
      expect(result.status).toBe(500);
    }
  });

  it("rejects binary content with the documented error text", async () => {
    untrustedFetchMock.mockResolvedValue(
      fakeResponse({ contentType: "image/png", status: 200 })
    );

    const result = await performPreBrowseChecks("https://example.com/img");
    expect(result).not.toBeNull();
    expect(isBrowseScrapeSuccessResponse(result!)).toBe(false);
    if (result && !isBrowseScrapeSuccessResponse(result)) {
      expect(result.error).toContain("Binary content detected");
      expect(result.error).toContain("image/png");
      expect(result.status).toBe(200);
      expect(result.url).toBe("https://example.com/img");
    }
  });

  it("routes PDFs to the local extraction pipeline, not any provider", async () => {
    untrustedFetchMock
      .mockResolvedValueOnce(
        fakeResponse({ contentType: "application/pdf", status: 200 })
      )
      .mockResolvedValueOnce(
        fakeResponse({
          contentType: "application/pdf",
          body: new ArrayBuffer(4),
        })
      );
    extractTextFromBufferMock.mockResolvedValue(new Ok("%PDF-EXTRACTED-TEXT"));

    const result = await performPreBrowseChecks("https://example.com/doc.pdf");
    expect(result).not.toBeNull();
    expect(isBrowseScrapeSuccessResponse(result!)).toBe(true);
    if (result && isBrowseScrapeSuccessResponse(result)) {
      expect(result.markdown).toBe("%PDF-EXTRACTED-TEXT");
      expect(result.url).toBe("https://example.com/doc.pdf");
    }
    expect(extractTextFromBufferMock).toHaveBeenCalledOnce();
  });

  it("maps a PDF extraction failure to an error result", async () => {
    untrustedFetchMock
      .mockResolvedValueOnce(
        fakeResponse({ contentType: "application/pdf", status: 200 })
      )
      .mockResolvedValueOnce(
        fakeResponse({
          contentType: "application/pdf",
          body: new ArrayBuffer(4),
        })
      );
    extractTextFromBufferMock.mockResolvedValue(
      new Err(new Error("tika down"))
    );

    const result = await performPreBrowseChecks("https://example.com/doc.pdf");
    expect(result).not.toBeNull();
    expect(isBrowseScrapeSuccessResponse(result!)).toBe(false);
    if (result && !isBrowseScrapeSuccessResponse(result)) {
      expect(result.error).toContain("tika down");
    }
  });
});

describe("browseUrls dispatch", () => {
  beforeEach(() => {
    untrustedFetchMock.mockReset();
    scrapeUrlMock.mockReset();
    clientFetchMock.mockReset();
  });

  it("applies the shared pre-check before the firecrawl provider", async () => {
    untrustedFetchMock.mockResolvedValue(
      fakeResponse({ contentType: "application/pdf", body: new ArrayBuffer(4) })
    );
    extractTextFromBufferMock.mockResolvedValue(new Ok("pdf text"));

    const [result] = await browseUrls(
      ["https://example.com/doc.pdf"],
      8,
      "markdown",
      { provider: "firecrawl" }
    );

    expect(scrapeUrlMock).not.toHaveBeenCalled();
    expect(result && isBrowseScrapeSuccessResponse(result)).toBe(true);
  });

  it("reaches the firecrawl provider for regular pages", async () => {
    untrustedFetchMock.mockResolvedValue(
      fakeResponse({ contentType: "text/html; charset=utf-8" })
    );
    scrapeUrlMock.mockResolvedValue({
      success: true,
      markdown: "# Rendered",
      metadata: { title: "Example", statusCode: 200 },
    });

    const [result] = await browseUrls(["https://example.com/"], 8, "markdown", {
      provider: "firecrawl",
    });

    expect(scrapeUrlMock).toHaveBeenCalledOnce();
    expect(result && isBrowseScrapeSuccessResponse(result)).toBe(true);
    if (result && isBrowseScrapeSuccessResponse(result)) {
      expect(result.markdown).toBe("# Rendered");
    }
  });
});

describe("browseUrlBrowserless (via browseUrls dispatch)", () => {
  beforeEach(() => {
    untrustedFetchMock.mockReset();
    clientFetchMock.mockReset();
  });

  const htmlHead = () =>
    untrustedFetchMock.mockResolvedValue(
      fakeResponse({ contentType: "text/html; charset=utf-8" })
    );

  const smartScrapeOk = (overrides: Record<string, unknown> = {}) =>
    fakeResponse({
      json: {
        ok: true,
        statusCode: 200,
        content: "<html></html>",
        contentType: "text/html",
        headers: {},
        strategy: "browser",
        attempted: ["http-fetch", "browser"],
        message: null,
        screenshot: null,
        pdf: null,
        markdown: "# Rendered by a real browser",
        links: ["https://example.com/next"],
        ...overrides,
      },
    });

  it("maps a successful smart-scrape response to the shared success contract", async () => {
    htmlHead();
    clientFetchMock.mockResolvedValue(smartScrapeOk({ screenshot: "aGk=" }));

    const [result] = await browseUrls(
      ["https://example.com/js-page"],
      8,
      "markdown",
      { provider: "browserless", links: true, screenshotMode: "viewport" }
    );

    expect(clientFetchMock).toHaveBeenCalledOnce();
    const [requestUrl, init] = clientFetchMock.mock.calls[0];
    expect(requestUrl).toContain("/smart-scrape");
    expect(requestUrl).toContain("timeout=30000");
    expect(JSON.parse(init.body)).toEqual({
      url: "https://example.com/js-page",
      formats: ["markdown", "screenshot", "links"],
      proxy: "residential",
    });

    expect(result && isBrowseScrapeSuccessResponse(result)).toBe(true);
    if (result && isBrowseScrapeSuccessResponse(result)) {
      expect(result.markdown).toBe("# Rendered by a real browser");
      expect(result.links).toEqual(["https://example.com/next"]);
      expect(result.screenshots).toEqual(["aGk="]);
      expect(result.status).toBe(200);
    }
  });

  it("maps the HTTP-200 error envelope to a per-URL error result", async () => {
    htmlHead();
    clientFetchMock.mockResolvedValue(
      fakeResponse({
        json: {
          ok: false,
          statusCode: 403,
          content: null,
          contentType: null,
          headers: {},
          strategy: "browser-captcha",
          attempted: ["http-fetch", "browser", "browser-captcha"],
          message: "Target refused all strategies",
          screenshot: null,
          pdf: null,
          markdown: null,
          links: null,
        },
      })
    );

    const [result] = await browseUrls(
      ["https://example.com/locked"],
      8,
      "markdown",
      { provider: "browserless" }
    );

    expect(result).not.toBeNull();
    expect(isBrowseScrapeSuccessResponse(result!)).toBe(false);
    if (result && !isBrowseScrapeSuccessResponse(result)) {
      expect(result.error).toBe("Target refused all strategies");
      expect(result.status).toBe(403);
      expect(result.url).toBe("https://example.com/locked");
    }
  });

  it("maps a non-200 transport response with its JSON message", async () => {
    htmlHead();
    clientFetchMock.mockResolvedValue(
      fakeResponse({
        ok: false,
        status: 429,
        json: { message: "Too many concurrent sessions" },
      })
    );

    const [result] = await browseUrls(
      ["https://example.com/limited"],
      8,
      "markdown",
      { provider: "browserless" }
    );

    expect(result && !isBrowseScrapeSuccessResponse(result)).toBeTruthy();
    if (result && !isBrowseScrapeSuccessResponse(result)) {
      expect(result.error).toContain("Too many concurrent sessions");
      expect(result.status).toBe(429);
    }
  });

  it("rejects an unexpected response shape instead of crashing", async () => {
    htmlHead();
    clientFetchMock.mockResolvedValue(fakeResponse({ json: "not an object" }));

    const [result] = await browseUrls(
      ["https://example.com/weird"],
      8,
      "markdown",
      { provider: "browserless" }
    );

    expect(result && !isBrowseScrapeSuccessResponse(result)).toBeTruthy();
    if (result && !isBrowseScrapeSuccessResponse(result)) {
      expect(result.error).toContain("Unexpected response from Browserless");
    }
  });

  it("falls back to the rendered HTML when no markdown came back", async () => {
    htmlHead();
    clientFetchMock.mockResolvedValue(
      smartScrapeOk({ markdown: null, screenshot: "c2NyZWVuc2hvdA==" })
    );

    const [result] = await browseUrls(
      ["https://example.com/visual"],
      8,
      "markdown",
      { provider: "browserless", screenshotMode: "fullPage" }
    );

    expect(result && isBrowseScrapeSuccessResponse(result)).toBe(true);
    if (result && isBrowseScrapeSuccessResponse(result)) {
      expect(result.markdown).toBe("<html></html>");
      expect(result.screenshots).toEqual(["c2NyZWVuc2hvdA=="]);
    }
  });

  it("errors when a successful scrape carries no text at all", async () => {
    htmlHead();
    clientFetchMock.mockResolvedValue(
      smartScrapeOk({ markdown: null, content: null })
    );

    const [result] = await browseUrls(
      ["https://example.com/empty"],
      8,
      "markdown",
      { provider: "browserless" }
    );

    expect(result && !isBrowseScrapeSuccessResponse(result)).toBeTruthy();
    if (result && !isBrowseScrapeSuccessResponse(result)) {
      expect(result.error).toContain("No content found");
    }
  });
});
