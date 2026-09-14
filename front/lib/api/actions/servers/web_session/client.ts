import config from "@app/lib/api/config";
import { clientFetch } from "@app/lib/egress/client";

/**
 * Client for the web-session sidecar (spec #203 as amended: a GENERIC
 * browser-session service — per-request real-browser fetches with per-domain
 * cookie jars, and per-site login-relay adapters; #205 deployed the service,
 * #207/#208 implement the endpoints against this contract). These tools are
 * built and tested against a stub of this module, so the contract is pinned
 * before the service grows in.
 */

export type WebSessionLoginState =
  | "none"
  | "awaiting_captcha"
  | "awaiting_otp"
  | "logged_in"
  | "login_failed"
  | "expired";

export type WebSessionCaptcha = {
  mimeType: string;
  data: string; // base64 PNG
};

export type WebSessionLoginStatusResponse = {
  state: WebSessionLoginState;
  lastLoggedInAt?: string | null;
};

export type WebSessionLoginStartResponse = {
  state: WebSessionLoginState;
  captcha?: WebSessionCaptcha;
};

export type WebSessionLoginStepResponse = {
  state: WebSessionLoginState;
  reason?: string;
};

export type WebSessionFetchResponse =
  | {
      outcome: "ok";
      url: string;
      title: string;
      content: string; // readable page content (markdown)
      sessionUsed: boolean; // a stored login session was replayed
      screenshot?: WebSessionCaptcha;
    }
  | { outcome: "error"; error: string };

// Sidecar operations are one short browser session (<= 105s) plus overhead,
// so the tool-side budget must exceed the sidecar's own session cap.
const SIDECAR_CALL_TIMEOUT_MS = 120_000;

async function callSidecar<T>(
  method: "GET" | "POST",
  path: string,
  body?: unknown
): Promise<T> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), SIDECAR_CALL_TIMEOUT_MS);
  try {
    const res = await clientFetch(`${config.getWebSessionBaseUrl()}${path}`, {
      method,
      headers:
        body === undefined ? undefined : { "Content-Type": "application/json" },
      body: body === undefined ? undefined : JSON.stringify(body),
      signal: controller.signal,
    });
    if (!res.ok) {
      throw new Error(
        `web-session sidecar responded HTTP ${res.status} on ${path}`
      );
    }
    return (await res.json()) as T;
  } finally {
    clearTimeout(timer);
  }
}

export const webSessionClient = {
  fetch: (url: string, screenshot?: boolean) =>
    callSidecar<WebSessionFetchResponse>("POST", "/fetch", { url, screenshot }),
  loginStatus: (site: string) =>
    callSidecar<WebSessionLoginStatusResponse>(
      "GET",
      `/login/status?site=${encodeURIComponent(site)}`
    ),
  loginStart: (site: string) =>
    callSidecar<WebSessionLoginStartResponse>("POST", "/login/start", { site }),
  loginSubmitCaptcha: (site: string, captchaText: string) =>
    callSidecar<WebSessionLoginStepResponse>("POST", "/login/captcha", {
      site,
      captchaText,
    }),
  loginSubmitOtp: (site: string, otp: string) =>
    callSidecar<WebSessionLoginStepResponse>("POST", "/login/otp", {
      site,
      otp,
    }),
};
