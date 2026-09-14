import { chromium } from "playwright-core";

import type { Config } from "./config.js";
import { type BrowserDriver, errorText, redactToken } from "./driver.js";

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

export function createBrowserlessDriver(cfg: Config): BrowserDriver {
  return {
    async handshake() {
      try {
        const browser = await chromium.connect({
          wsEndpoint: browserlessWsUrl(cfg),
          timeout: cfg.handshakeTimeoutMs,
        });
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
  };
}
