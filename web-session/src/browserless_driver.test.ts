import { beforeEach, describe, expect, it, vi } from "vitest";

// ---------------------------------------------------------------------------
// Regression harness for the Browserless proxy trap: ONLY the default context
// inherits the connection's residential proxy, so hydration must NEVER build
// a fresh context — it must addCookies onto the default context instead
// (live 2026-10-04: submitOtp's newContext({storageState}) hydration died
// with ERR_TUNNEL_CONNECTION_FAILED on every navigation, 3/3, while
// default-context sessions reached the same URL fine).
// ---------------------------------------------------------------------------

const recorded = vi.hoisted(() => ({
  newContextCalls: [] as Array<Record<string, unknown> | undefined>,
  addCookiesCalls: [] as Array<Array<Record<string, unknown>>>,
  defaultContextPages: [] as unknown[],
}));

vi.mock("playwright-core", () => ({
  chromium: {
    connect: vi.fn(async () => {
      recorded.newContextCalls = [];
      recorded.addCookiesCalls = [];
      recorded.defaultContextPages = [];
      const defaultContext = {
        addCookies: vi.fn(async (cookies: Array<Record<string, unknown>>) => {
          recorded.addCookiesCalls.push(cookies);
        }),
        storageState: vi.fn(async () => ({
          cookies: [
            {
              name: "captured",
              value: "1",
              domain: "ireps.gov.in",
              path: "/",
              expires: -1,
              httpOnly: false,
              secure: true,
              sameSite: "Lax",
            },
          ],
          origins: [],
        })),
        newPage: vi.fn(async () => {
          const page = {
            on: vi.fn(),
            close: vi.fn(async () => {}),
            evaluate: vi.fn(async () => "done"),
          };
          recorded.defaultContextPages.push(page);
          return page;
        }),
      };
      const browser = {
        contexts: vi.fn(() => [defaultContext]),
        newContext: vi.fn(async (opts?: Record<string, unknown>) => {
          recorded.newContextCalls.push(opts);
          throw new Error(
            "newContext must never be called — it drops the residential proxy"
          );
        }),
        close: vi.fn(async () => {}),
      };
      return browser;
    }),
  },
}));

import { createBrowserlessDriver } from "./browserless_driver.js";
import type { Config } from "./config.js";

function cfg(): Config {
  return {
    browserlessApiKey: "test-key",
    browserlessBaseUrl: "https://production-sfo.browserless.io",
    proxyCountry: "in",
    sessionTimeoutMs: 30_000,
    handshakeTimeoutMs: 20_000,
    port: 0,
  } as unknown as Config;
}

// The wrapPage seam exercises a handful of PageHandle methods; the fake page
// above satisfies them via the no-op `on` + evaluate. Keep `fn` minimal: run
// one evaluate and capture through the seam like the real callers do.
const noopFn = async (page: {
  evaluate: (fn: () => string) => Promise<string>;
}): Promise<string> => page.evaluate(() => "noop");

describe("browserless_driver withSession hydration (proxy trap regression)", () => {
  beforeEach(() => {
    recorded.newContextCalls = [];
    recorded.addCookiesCalls = [];
    recorded.defaultContextPages = [];
  });

  it("hydrates session state onto the DEFAULT context — never newContext", async () => {
    const driver = createBrowserlessDriver(cfg());
    await driver.withSession(noopFn as never, {
      storageState: {
        cookies: [
          {
            name: "JSESSIONID",
            value: "abc",
            domain: "www.ireps.gov.in",
            path: "/",
            expires: 1735689600,
            httpOnly: true,
            secure: true,
            sameSite: "Lax",
          },
        ],
        origins: [
          {
            origin: "https://www.ireps.gov.in",
            localStorage: [{ name: "keep", value: "me" }],
          },
        ],
      },
    });

    // The regression: a fresh context drops the proxy — assert it is never
    // built, with or without storage state.
    expect(recorded.newContextCalls).toHaveLength(0);
    // Cookies land on the default context, field-mapped (GEN4 boundary).
    expect(recorded.addCookiesCalls).toHaveLength(1);
    expect(recorded.addCookiesCalls[0]).toEqual([
      {
        name: "JSESSIONID",
        value: "abc",
        domain: "www.ireps.gov.in",
        path: "/",
        expires: 1735689600,
        httpOnly: true,
        secure: true,
        sameSite: "Lax",
      },
    ]);
  });

  it("runs proxyless callers on the default context without touching cookies", async () => {
    const driver = createBrowserlessDriver(cfg());
    await driver.withSession(noopFn as never);

    expect(recorded.newContextCalls).toHaveLength(0);
    expect(recorded.addCookiesCalls).toHaveLength(0);
    expect(recorded.defaultContextPages).toHaveLength(1);
  });

  it("skips addCookies entirely for an empty cookie jar", async () => {
    const driver = createBrowserlessDriver(cfg());
    await driver.withSession(noopFn as never, {
      storageState: { cookies: [] },
    });

    expect(recorded.newContextCalls).toHaveLength(0);
    expect(recorded.addCookiesCalls).toHaveLength(0);
  });
});
