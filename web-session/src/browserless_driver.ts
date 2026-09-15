import { chromium, type Browser, type Page } from "playwright-core";

import type { Config } from "./config.js";
import {
  type BrowserDriver,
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
      page.evaluate<string>(
        "() => document.body.innerText.replace(/\\s+/g, ' ')"
      ),
    evaluate: <T>(script: string) => page.evaluate<T>(script),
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
      const browser = await connect();
      try {
        // Cast at the seam: our SessionState is the loose storageState
        // shape; playwright's own type is stricter but structurally the same.
        const context = opts?.storageState
          ? await browser.newContext({
              storageState: opts.storageState as never,
            })
          : (browser.contexts()[0] ?? (await browser.newContext()));
        const page = await context.newPage();
        let captured: SessionState | null = null;
        const capture = async (): Promise<SessionState | null> => {
          captured = (await context.storageState()) as SessionState;
          return captured;
        };
        const result = await fn(wrapPage(page), capture);
        if (!captured) {
          captured = (await context.storageState()) as SessionState;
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
    },
  };
}
