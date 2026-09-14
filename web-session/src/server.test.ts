import { describe, expect, it, vi } from "vitest";
import { loadConfig } from "./config.js";
import {
  type BrowserDriver,
  type HandshakeResult,
  redactToken,
} from "./driver.js";
import { createAppServer } from "./server.js";

function fakeDriver(result: HandshakeResult): BrowserDriver {
  return {
    async handshake() {
      return result;
    },
  };
}

function throwingDriver(error: Error): BrowserDriver {
  return {
    async handshake() {
      throw error;
    },
  };
}

async function withServer<T>(
  driver: BrowserDriver,
  fn: (base: string) => Promise<T>,
  redact?: (text: string) => string
): Promise<T> {
  const server = createAppServer(driver, redact);
  await new Promise<void>((resolve) => server.listen(0, () => resolve()));
  const address = server.address();
  if (address === null || typeof address === "string") {
    throw new Error("expected a TCP address");
  }
  try {
    return await fn(`http://127.0.0.1:${address.port}`);
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
}

describe("config (fail loud at boot)", () => {
  it("throws when BROWSERLESS_API_KEY is missing", () => {
    expect(() => loadConfig({})).toThrow(/BROWSERLESS_API_KEY/);
  });

  it("rejects session timeouts above the plan cap", () => {
    expect(() =>
      loadConfig({
        BROWSERLESS_API_KEY: "tok",
        BROWSERLESS_SESSION_TIMEOUT_MS: "300000",
      })
    ).toThrow(/120000/);
  });

  it("throws on a malformed integer instead of silently applying the default", () => {
    // The silent path would turn "5000abc" into the 105000 default and
    // bypass the plan-cap guard entirely — the half-configured boot this
    // loader exists to prevent.
    expect(() =>
      loadConfig({
        BROWSERLESS_API_KEY: "tok",
        BROWSERLESS_SESSION_TIMEOUT_MS: "5000abc",
      })
    ).toThrow(/BROWSERLESS_SESSION_TIMEOUT_MS/);
    expect(() =>
      loadConfig({
        BROWSERLESS_API_KEY: "tok",
        BROWSERLESS_HANDSHAKE_TIMEOUT_MS: "30s",
      })
    ).toThrow(/BROWSERLESS_HANDSHAKE_TIMEOUT_MS/);
    expect(() =>
      loadConfig({
        BROWSERLESS_API_KEY: "tok",
        PORT: "not-a-port",
      })
    ).toThrow(/PORT/);
  });

  it("accepts explicit integers over the defaults", () => {
    const cfg = loadConfig({
      BROWSERLESS_API_KEY: "tok",
      PORT: "4599",
      BROWSERLESS_SESSION_TIMEOUT_MS: "90000",
      BROWSERLESS_HANDSHAKE_TIMEOUT_MS: "45000",
    });
    expect(cfg.port).toBe(4599);
    expect(cfg.sessionTimeoutMs).toBe(90_000);
    expect(cfg.handshakeTimeoutMs).toBe(45_000);
  });

  it("applies documented defaults", () => {
    const cfg = loadConfig({ BROWSERLESS_API_KEY: "tok" });
    expect(cfg.port).toBe(3010);
    expect(cfg.browserlessBaseUrl).toBe(
      "https://production-sfo.browserless.io"
    );
    expect(cfg.sessionTimeoutMs).toBe(105_000);
  });
});

describe("GET /healthz", () => {
  it("answers 200 ok without touching the driver", async () => {
    await withServer(fakeDriver({ ok: true, userAgent: "x" }), async (base) => {
      const res = await fetch(`${base}/healthz`);
      expect(res.status).toBe(200);
      expect(await res.json()).toEqual({ status: "ok" });
    });
  });
});

describe("GET /status", () => {
  it("reports ok with the handshake's user agent when the driver connects", async () => {
    await withServer(
      fakeDriver({ ok: true, userAgent: "Mozilla/5.0 (test)" }),
      async (base) => {
        const res = await fetch(`${base}/status`);
        expect(res.status).toBe(200);
        expect(await res.json()).toEqual({
          status: "ok",
          browserless: { ok: true, userAgent: "Mozilla/5.0 (test)" },
        });
      }
    );
  });

  it("reports 503 degraded with the driver's redacted error, never a throw", async () => {
    await withServer(
      fakeDriver({ ok: false, error: "WebSocket error: 401 [redacted]" }),
      async (base) => {
        const res = await fetch(`${base}/status`);
        expect(res.status).toBe(503);
        expect(await res.json()).toEqual({
          status: "degraded",
          browserless: { ok: false, error: "WebSocket error: 401 [redacted]" },
        });
      }
    );
  });

  it("answers a generic 500 (and logs redacted) when a buggy driver throws", async () => {
    const stderrWrite = vi
      .spyOn(process.stderr, "write")
      .mockImplementation(() => true);
    try {
      await withServer(
        throwingDriver(new Error("connect failed: token=sekrit-value")),
        async (base) => {
          const res = await fetch(`${base}/status`);
          expect(res.status).toBe(500);
          expect(await res.json()).toEqual({
            status: "error",
            error: "internal error",
          });
        },
        (text) => redactToken("sekrit-value", text)
      );
      const logged = stderrWrite.mock.calls
        .map((args) => String(args[0]))
        .join("\n");
      expect(logged).toContain("[redacted]");
      expect(logged).not.toContain("sekrit-value");
    } finally {
      stderrWrite.mockRestore();
    }
  });
});

describe("redactToken", () => {
  it("replaces every verbatim occurrence", () => {
    expect(redactToken("tok", "a tok b tok c")).toBe(
      "a [redacted] b [redacted] c"
    );
  });

  it("replaces the percent-encoded form when it differs", () => {
    expect(redactToken("a/b+c", "url=https://x.io/?t=a%2Fb%2Bc&ok=1")).toBe(
      "url=https://x.io/?t=[redacted]&ok=1"
    );
  });

  it("leaves text without the token untouched", () => {
    expect(redactToken("tok", "nothing here")).toBe("nothing here");
  });
});

describe("unknown routes", () => {
  it("answers JSON 404", async () => {
    await withServer(fakeDriver({ ok: true, userAgent: "x" }), async (base) => {
      const res = await fetch(`${base}/nope`);
      expect(res.status).toBe(404);
      expect(await res.json()).toMatchObject({
        error: expect.stringContaining("/nope"),
      });
    });
  });
});
