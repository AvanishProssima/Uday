import { chromium, type Browser, type Page } from "playwright-core";

import type { Config } from "./config.js";
import { logError } from "./logger.js";
import {
  type BrowserDriver,
  type DialogEvent,
  errorText,
  type HandshakeResult,
  type PageHandle,
  redactToken,
  type SessionState,
} from "./driver.js";

/**
 * Builds the Browserless WSS endpoint. Same account and token as the front
 * family's smart-scrape browse; the residential India sticky proxy keeps a
 * consistent exit IP (IREPS logs "we have captured your system IP").
 */
export function browserlessWsUrl(cfg: Config): string {
  const params = new URLSearchParams({
    token: cfg.browserlessApiKey,
    proxy: "residential",
    proxyCountry: cfg.proxyCountry,
    proxySticky: "1",
    timeout: String(cfg.sessionTimeoutMs),
  });
  const wsOrigin = cfg.browserlessBaseUrl.replace(/^http/, "ws");
  return `${wsOrigin}/chromium/playwright?${params}`;
}

/** Wraps a Playwright page into the driver-seam PageHandle. */
function wrapPage(page: Page): PageHandle {
  const dialogs: DialogEvent[] = [];
  // Playwright auto-DISMISSES dialogs with no handler — the site's answer
  // would vanish unseen (the IREPS bug class). Accept like a user clicking
  // OK and record; adapters drain after the action that triggers them.
  page.on("dialog", (dialog) => {
    dialogs.push({ type: dialog.type(), message: dialog.message() });
    void dialog.accept().catch((error) => {
      // A wedged dialog would stall the next page action with no trace —
      // log it so the stall is explainable from the service logs.
      logError({
        msg: "browserless: dialog accept failed",
        error: errorText(error),
      });
    });
  });
  return {
    url: () => Promise.resolve(page.url()),
    title: () => page.title(),
    goto: (url) =>
      page
        .goto(url, { waitUntil: "domcontentloaded", timeout: 60_000 })
        .then(() => undefined),
    fill: (selector, value) => page.fill(selector, value, { timeout: 10_000 }),
    click: (selector) =>
      page.click(selector, { timeout: 10_000 }).then(() => undefined),
    getAttribute: (selector, name) => page.getAttribute(selector, name),
    isVisible: (selector) =>
      page
        .locator(selector)
        .first()
        .isVisible()
        .catch(() => false),
    text: () =>
      // IIFE form is REQUIRED here: Browserless's playwright evaluates a
      // bare arrow-function STRING to a function object it never calls —
      // text() silently returned undefined on EVERY page since creation
      // (titles worked, content came back empty; hit live 2026-09-16). The
      // immediately-invoked form is the one the adapter's working evaluate
      // calls already use.
      page.evaluate<string>(
        "(() => { return document.body.innerText.replace(/\\s+/g, ' '); })()"
      ),
    evaluate: <T>(script: string) => page.evaluate<T>(script),
    drainDialogs: async () => {
      const out = [...dialogs];
      dialogs.length = 0;
      return out;
    },
    screenshot: () => page.screenshot({ type: "png" }) as Promise<Buffer>,
    waitFor: (ms) => page.waitForTimeout(ms),
  };
}

export function createBrowserlessDriver(cfg: Config): BrowserDriver {
  const connect = (): Promise<Browser> =>
    chromium.connect({
      wsEndpoint: browserlessWsUrl(cfg),
      timeout: cfg.handshakeTimeoutMs,
    });

  return {
    async handshake(): Promise<HandshakeResult> {
      try {
        const browser = await connect();
        try {
          // The default context inherits proxy/launch settings — a fresh
          // browser.newPage() context would not (the Browserless docs trap).
          const context = browser.contexts()[0] ?? (await browser.newContext());
          const page = await context.newPage();
          const userAgent = await page.evaluate(() => navigator.userAgent);
          await page.close();
          return { ok: true, userAgent };
        } finally {
          await browser.close();
        }
      } catch (error) {
        return {
          ok: false,
          error: redactToken(cfg.browserlessApiKey, errorText(error)),
        };
      }
    },

    async withSession<T>(
      fn: (
        page: PageHandle,
        capture: () => Promise<SessionState | null>
      ) => Promise<T>,
      opts?: { storageState?: SessionState | null }
    ): Promise<T> {
      try {
        const browser = await connect();
        try {
          // ONLY the default context inherits the connection's residential
          // proxy — browser.newContext({storageState}) dials the gateway
          // without the proxy credentials and every navigation fails the
          // CONNECT (hit live 2026-10-04: submitOtp's hydration died with
          // ERR_TUNNEL_CONNECTION_FAILED 3/3 while default-context sessions
          // reached the same URL fine). Hydrate onto the default context
          // instead: the login flows depend on cookies only ("only cookies
          // survive the hydration"), and each withSession opens a throwaway
          // browser, so nothing leaks across requests. localStorage origins
          // are deliberately not restored — no login flow relies on them.
          const context = browser.contexts()[0] ?? (await browser.newContext());
          if (opts?.storageState && opts.storageState.cookies.length > 0) {
            await context.addCookies(toPlaywrightCookies(opts.storageState));
          }
          const page = await context.newPage();
          let captured: SessionState | null = null;
          const capture = async (): Promise<SessionState | null> => {
            captured = fromPlaywrightStorageState(await context.storageState());
            return captured;
          };
          const result = await fn(wrapPage(page), capture);
          if (!captured) {
            captured = fromPlaywrightStorageState(await context.storageState());
          }
          try {
            await page.close();
          } finally {
            await browser.close();
          }
          return result;
        } catch (error) {
          await browser.close().catch(() => {});
          throw error;
        }
      } catch (error) {
        // Redact AT THE SOURCE: connect/context errors echo the WSS URL
        // (token in the query string) and everything upstream — relay
        // reasons, /login responses, logs — trusts this message.
        throw new Error(redactToken(cfg.browserlessApiKey, errorText(error)), {
          cause: error,
        });
      }
    },
  };
}

// playwright-core does not export its StorageState type from the top level;
// derive it structurally from the context factory's own parameter.
type PwStorageState = NonNullable<
  Parameters<Browser["newContext"]>[0]
>["storageState"];
// context.storageState() always returns the object form (the string form is
// a file path only accepted as an input).
type PwStorageObject = Extract<PwStorageState, { cookies: unknown }>;

/**
 * GEN4-safe boundary between our loose SessionState and playwright's strict
 * storageState: map cookie records field-by-field instead of casting, so a
 * malformed cookie fails loudly here rather than corrupting a login session.
 */
type PwCookie = PwStorageObject["cookies"][number];
function toPlaywrightCookies(state: SessionState): PwCookie[] {
  return state.cookies.map((c) => ({
    name: String(c.name ?? ""),
    value: String(c.value ?? ""),
    domain: String(c.domain ?? ""),
    path: String(c.path ?? "/"),
    expires: typeof c.expires === "number" ? c.expires : -1,
    httpOnly: c.httpOnly === true,
    secure: c.secure === true,
    sameSite:
      c.sameSite === "Strict" || c.sameSite === "Lax" || c.sameSite === "None"
        ? c.sameSite
        : "Lax",
  }));
}

function toPlaywrightStorageState(state: SessionState): PwStorageState {
  return {
    cookies: toPlaywrightCookies(state),
    origins: (state.origins ?? []).map((o) => ({
      origin: String(o.origin ?? ""),
      localStorage: Array.isArray(o.localStorage)
        ? o.localStorage.map((e) => ({
            name: String((e as Record<string, unknown>).name ?? ""),
            value: String((e as Record<string, unknown>).value ?? ""),
          }))
        : [],
    })),
  };
}

function fromPlaywrightStorageState(state: PwStorageObject): SessionState {
  return {
    cookies: state.cookies.map((c) => ({ ...c })),
    origins: state.origins.map((o) => ({ ...o })),
  };
}
