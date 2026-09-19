import { describe, expect, it } from "vitest";
import { loadConfig } from "./config.js";
import {
  type BrowserDriver,
  type HandshakeResult,
  type PageHandle,
  type SessionState,
} from "./driver.js";
import type { LoginRelay } from "./login.js";
import { createAppServer } from "./server.js";

function fakeDriver(result: HandshakeResult): BrowserDriver {
  return {
    async handshake() {
      return result;
    },
    async withSession<T>(
      fn: (
        page: PageHandle,
        capture: () => Promise<SessionState | null>
      ) => Promise<T>
    ): Promise<T> {
      const fakePage = {
        url: async () => "https://example.com/page",
        title: async () => "Example",
        goto: async () => {},
        fill: async () => {},
        click: async () => {},
        getAttribute: async () => null,
        isVisible: async () => false,
        text: async () => "example page text",
        evaluate: async <T>() => undefined as T,
        drainDialogs: async () => [],
        screenshot: async () => Buffer.from("png"),
        waitFor: async () => {},
      } as PageHandle;
      return fn(fakePage, async () => null);
    },
  };
}

async function withServer<T>(
  driver: BrowserDriver,
  fn: (base: string) => Promise<T>,
  relays: Map<string, LoginRelay> = new Map()
): Promise<T> {
  const server = createAppServer(driver, relays);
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

  it("throws on malformed integers instead of silently defaulting", () => {
    expect(() =>
      loadConfig({ BROWSERLESS_API_KEY: "tok", PORT: "5000abc" })
    ).toThrow(/PORT must be an integer/);
  });

  it("applies documented defaults", () => {
    const cfg = loadConfig({ BROWSERLESS_API_KEY: "tok" });
    expect(cfg.port).toBe(3010);
    expect(cfg.browserlessBaseUrl).toBe(
      "https://production-sfo.browserless.io"
    );
    expect(cfg.sessionTimeoutMs).toBe(105_000);
    expect(cfg.captchaWindowMs).toBe(95_000);
    // The login mobile is per-CALL data (the agent asks the user), never
    // deployment config — the key must not exist at all.
    expect(cfg).not.toHaveProperty("irepsLoginMobile");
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
});

describe("unknown routes", () => {
  it("answers JSON 404", async () => {
    await withServer(fakeDriver({ ok: true, userAgent: "x" }), async (base) => {
      const res = await fetch(`${base}/nope`);
      expect(res.status).toBe(404);
      const body: unknown = await res.json();
      const error =
        typeof body === "object" && body !== null && "error" in body
          ? String((body as Record<string, unknown>).error)
          : "";
      expect(error).toContain("/nope");
    });
  });
});

describe("POST /login/start solve mode", () => {
  function fakeRelayRecordingStart(calls: unknown[]): LoginRelay {
    return {
      async start(opts?: unknown) {
        calls.push(opts);
        return { state: "awaiting_captcha" };
      },
      async verify() {
        return { state: "none" };
      },
      hasSession() {
        return false;
      },
      domain: "site.test",
      async submitCaptcha() {
        return { state: "none" };
      },
      async submitOtp() {
        return { state: "none" };
      },
      async withLoginSession<T>(fn: (page: PageHandle) => Promise<T>) {
        throw new Error("not used in this test");
      },
    } as unknown as LoginRelay;
  }

  it("forwards solve:'human' and normalizes an absent solve to 'auto'", async () => {
    const calls: unknown[] = [];
    const relays = new Map([["test", fakeRelayRecordingStart(calls)]]);
    await withServer(
      fakeDriver({ ok: true, userAgent: "x" }),
      async (base) => {
        const human = await fetch(`${base}/login/start`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            site: "test",
            mobile: "9999999999",
            solve: "human",
          }),
        });
        expect(human.status).toBe(200);

        const defaulted = await fetch(`${base}/login/start`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ site: "test", mobile: "9999999999" }),
        });
        expect(defaulted.status).toBe(200);

        expect(calls).toEqual([
          { solve: "human", mobile: "9999999999" },
          { solve: "auto", mobile: "9999999999" },
        ]);
      },
      relays
    );
  });

  it("rejects an unknown solve value with 400 and never reaches the relay", async () => {
    const calls: unknown[] = [];
    const relays = new Map([["test", fakeRelayRecordingStart(calls)]]);
    await withServer(
      fakeDriver({ ok: true, userAgent: "x" }),
      async (base) => {
        const res = await fetch(`${base}/login/start`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            site: "test",
            mobile: "9999999999",
            solve: "robot",
          }),
        });
        expect(res.status).toBe(400);
        expect(calls).toEqual([]);
      },
      relays
    );
  });

  it("requires the caller's mobile — the number is user data, never config", async () => {
    const calls: unknown[] = [];
    const relays = new Map([["test", fakeRelayRecordingStart(calls)]]);
    await withServer(
      fakeDriver({ ok: true, userAgent: "x" }),
      async (base) => {
        for (const body of [
          { site: "test" }, // absent
          { site: "test", mobile: "" }, // empty
          { site: "test", mobile: "12345" }, // too short
          { site: "test", mobile: "98seven891" }, // non-digits
        ]) {
          const res = await fetch(`${base}/login/start`, {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify(body),
          });
          expect(res.status).toBe(400);
        }
        expect(calls).toEqual([]);
      },
      relays
    );
  });

  it("trims the mobile before validating and forwarding", async () => {
    const calls: unknown[] = [];
    const relays = new Map([["test", fakeRelayRecordingStart(calls)]]);
    await withServer(
      fakeDriver({ ok: true, userAgent: "x" }),
      async (base) => {
        const res = await fetch(`${base}/login/start`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ site: "test", mobile: " 9999999999 " }),
        });
        expect(res.status).toBe(200);
        expect(calls).toEqual([{ solve: "auto", mobile: "9999999999" }]);
      },
      relays
    );
  });
});
