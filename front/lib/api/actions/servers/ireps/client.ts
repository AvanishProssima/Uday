import config from "@app/lib/api/config";
import { clientFetch } from "@app/lib/egress/client";

/**
 * Client for the ireps session sidecar (#203; the service deployed by #205,
 * endpoints landed with #207/#208). The contract here is the source of truth
 * the sidecar implements — these tools are built and tested against a stub
 * of this module, so the contract is pinned before the service grows in.
 */

export type IrepsLoginState =
  | "none"
  | "awaiting_captcha"
  | "awaiting_otp"
  | "logged_in"
  | "login_failed"
  | "expired";

export type IrepsCaptcha = {
  mimeType: string;
  data: string; // base64 PNG
};

export type IrepsLoginStatusResponse = {
  state: IrepsLoginState;
  lastLoggedInAt?: string | null;
};

export type IrepsLoginStartResponse = {
  state: IrepsLoginState;
  captcha?: IrepsCaptcha;
};

export type IrepsLoginStepResponse = {
  state: IrepsLoginState;
  reason?: string;
};

export type IrepsSearchResult = {
  tenderNo: string;
  title: string;
  organisation?: string;
  status?: string;
  workArea?: string;
  dueDate?: string;
  detailUrl?: string;
};

export type IrepsSearchResponse =
  | { outcome: "ok"; total: number; results: IrepsSearchResult[] }
  | { outcome: "login_required" }
  | { outcome: "site_changed"; detail?: string }
  | { outcome: "rate_limited" };

export type IrepsTenderResponse =
  | { outcome: "ok"; tender: Record<string, string | null> }
  | { outcome: "login_required" }
  | { outcome: "not_found" };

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
    const res = await clientFetch(`${config.getIrepsBaseUrl()}${path}`, {
      method,
      headers:
        body === undefined ? undefined : { "Content-Type": "application/json" },
      body: body === undefined ? undefined : JSON.stringify(body),
      signal: controller.signal,
    });
    if (!res.ok) {
      throw new Error(`ireps sidecar responded HTTP ${res.status} on ${path}`);
    }
    return (await res.json()) as T;
  } finally {
    clearTimeout(timer);
  }
}

export const irepsClient = {
  loginStatus: () =>
    callSidecar<IrepsLoginStatusResponse>("GET", "/login/status"),
  loginStart: () =>
    callSidecar<IrepsLoginStartResponse>("POST", "/login/start"),
  loginSubmitCaptcha: (captchaText: string) =>
    callSidecar<IrepsLoginStepResponse>("POST", "/login/captcha", {
      captchaText,
    }),
  loginSubmitOtp: (otp: string) =>
    callSidecar<IrepsLoginStepResponse>("POST", "/login/otp", { otp }),
  search: (query: string, filters?: Record<string, string>) =>
    callSidecar<IrepsSearchResponse>("POST", "/search", { query, filters }),
  getTender: (tenderId: string) =>
    callSidecar<IrepsTenderResponse>(
      "GET",
      `/tender/${encodeURIComponent(tenderId)}`
    ),
};
