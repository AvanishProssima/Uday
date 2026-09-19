import config from "@app/lib/api/config";
import { clientFetch } from "@app/lib/egress/client";
import { z } from "zod";

/**
 * Client for the web-session sidecar (spec #203 as amended: a GENERIC
 * browser-session service — per-request real-browser fetches with per-domain
 * cookie jars, and per-site login-relay adapters; #205 deployed the service,
 * #207/#208 implement the endpoints against this contract). These tools are
 * built and tested against a stub of this module, so the contract is pinned
 * before the service grows in.
 *
 * Fetch outcomes are typed per #206/#203 story 19: `login_required` is the
 * sidecar's response-shape expiry detection for a CONFIGURED site (the agent
 * starts the login relay instead of guessing from page content). `site_changed`
 * and `rate_limited` are deliberately NOT typed in v1: the operator amendment
 * dropped server-side structured parsing (site_changed's producer) and the
 * search-rate ceiling, so those conditions ride `error` strings until a
 * configured adapter needs them typed.
 */

const loginStateSchema = z.enum([
  "none",
  "awaiting_captcha",
  "awaiting_otp",
  "logged_in",
  "login_failed",
  "expired",
]);

// Base64-encoded images carried by the contract (login captcha + fetch
// screenshots).
const imageSchema = z.object({
  mimeType: z.string(),
  data: z.string(), // base64 PNG
});

const loginStatusSchema = z.object({
  state: loginStateSchema,
  lastLoggedInAt: z.string().nullable().optional(),
});

const loginStartSchema = z.object({
  state: loginStateSchema,
  captcha: imageSchema.optional(),
});

const loginStepSchema = z.object({
  state: loginStateSchema,
  reason: z.string().optional(),
});

const fetchResponseSchema = z.discriminatedUnion("outcome", [
  z.object({
    outcome: z.literal("ok"),
    url: z.string(),
    title: z.string(),
    content: z.string(), // readable page content (markdown)
    sessionUsed: z.boolean(), // a stored login session was replayed
    actionsApplied: z.array(z.string()).optional(), // fill/click outcomes
    screenshot: imageSchema.optional(),
  }),
  z.object({
    outcome: z.literal("login_required"),
    site: z.string(),
  }),
  z.object({
    outcome: z.literal("error"),
    error: z.string(),
  }),
]);

export type WebSessionLoginState = z.infer<typeof loginStateSchema>;
export type WebSessionImage = z.infer<typeof imageSchema>;
export type WebSessionLoginStatusResponse = z.infer<typeof loginStatusSchema>;
export type WebSessionLoginStartResponse = z.infer<typeof loginStartSchema>;
export type WebSessionLoginStepResponse = z.infer<typeof loginStepSchema>;
export type WebSessionFetchResponse = z.infer<typeof fetchResponseSchema>;

// Sidecar operations are one short browser session (<= 105s) plus overhead,
// so the tool-side budget must exceed the sidecar's own session cap.
const SIDECAR_CALL_TIMEOUT_MS = 120_000;

async function callSidecar<T>(
  schema: z.ZodType<T>,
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
    const parsed = schema.safeParse(await res.json());
    if (!parsed.success) {
      // Loud on contract drift — a silent cast would corrupt tool output.
      throw new Error(
        `web-session sidecar contract violation on ${path}: ${parsed.error.message}`
      );
    }
    return parsed.data;
  } finally {
    clearTimeout(timer);
  }
}

export const webSessionClient = {
  fetch: (url: string, screenshot?: boolean, actions?: unknown) =>
    callSidecar(fetchResponseSchema, "POST", "/fetch", {
      url,
      screenshot,
      actions,
    }),
  loginStatus: (site: string) =>
    callSidecar(
      loginStatusSchema,
      "GET",
      `/login/status?site=${encodeURIComponent(site)}`
    ),
  loginStart: (site: string, mobile: string, solve?: "auto" | "human") =>
    callSidecar(loginStartSchema, "POST", "/login/start", {
      site,
      mobile,
      ...(solve ? { solve } : {}),
    }),
  loginSubmitCaptcha: (site: string, captchaText: string) =>
    callSidecar(loginStepSchema, "POST", "/login/captcha", {
      site,
      captchaText,
    }),
  loginSubmitOtp: (site: string, otp: string) =>
    callSidecar(loginStepSchema, "POST", "/login/otp", {
      site,
      otp,
    }),
};
