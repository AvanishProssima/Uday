import apiConfig from "@app/lib/api/config";
import logger from "@app/logger/logger";
import crypto from "crypto";

/**
 * Razorpay payments seam (spec #333): the minimal typed client the
 * prepaid-packs flow needs. Plain HTTPS with Basic auth — no SDK
 * dependency. Every function throws on infra/auth failure (callers
 * surface provider errors); signature verification is the only
 * cryptography in the app's Razorpay surface.
 *
 * API reference: POST/GET https://api.razorpay.com/v1/payment_links
 * Webhooks: HMAC-SHA256 hex over the RAW request body vs the
 * X-Razorpay-Signature header (https://razorpay.com/docs/webhooks/).
 */

export const RAZORPAY_API_BASE = "https://api.razorpay.com/v1";

// House convention (webbrowse, upload_from_url, egress_policy): outbound
// fetches carry an explicit timeout so a hung provider connection cannot
// stall the caller up to undici's ~300s defaults.
const RAZORPAY_REQUEST_TIMEOUT_MS = 30_000;

export type RazorpayPaymentLinkStatus =
  | "created"
  | "partially_paid"
  | "paid"
  | "expired"
  | "cancelled";

export interface RazorpayPaymentLink {
  id: string;
  entity: "payment_link";
  amount: number;
  currency: string;
  status: RazorpayPaymentLinkStatus;
  short_url: string;
  reference_id: string | null;
  notes: Record<string, string>;
  expire_by: number | null;
  expired_at: number | null;
  cancelled_at: number | null;
  amount_paid: number;
  created_at: number;
}

export interface RazorpayWebhookEvent {
  event: string;
  payload: {
    payment_link?: { entity: RazorpayWebhookPaymentLink };
    payment?: { entity: RazorpayWebhookPayment };
  };
}

export interface RazorpayWebhookPaymentLink {
  id: string;
  status: string;
  reference_id: string | null;
  notes: Record<string, string>;
}

export interface RazorpayWebhookPayment {
  id: string;
  status: string;
  error_description?: string | null;
  // Link-based payments usually carry the link id; not contractually
  // guaranteed — correlation is best-effort (see chargeback).
  payment_link_id?: string | null;
  notes?: Record<string, string>;
}

export class RazorpayApiError extends Error {
  constructor(
    message: string,
    readonly status: number,
    readonly body: string
  ) {
    super(message);
    this.name = "RazorpayApiError";
  }
}

async function razorpayRequest<T>(
  path: string,
  init: RequestInit = {}
): Promise<T> {
  const keyId = apiConfig.getRazorpayKeyId();
  const keySecret = apiConfig.getRazorpayKeySecret();
  const authorization = Buffer.from(`${keyId}:${keySecret}`).toString("base64");

  const res = await fetch(`${RAZORPAY_API_BASE}${path}`, {
    ...init,
    signal: AbortSignal.timeout(RAZORPAY_REQUEST_TIMEOUT_MS),
    headers: {
      authorization: `Basic ${authorization}`,
      "content-type": "application/json",
      ...(init.headers ?? {}),
    },
  });
  const body = await res.text();
  if (!res.ok) {
    throw new RazorpayApiError(
      `Razorpay API ${path} failed with ${res.status}`,
      res.status,
      body
    );
  }
  return JSON.parse(body) as T;
}

export async function createRazorpayPaymentLink({
  amount,
  currency,
  notes,
  referenceId,
  description,
  expireBy,
}: {
  // Smallest currency unit: paise for INR (₹300 → 30000).
  amount: number;
  currency: string;
  // ≤15 keys, ≤256 chars per value (Razorpay limit).
  notes: Record<string, string>;
  referenceId: string;
  description: string;
  expireBy?: Date;
}): Promise<RazorpayPaymentLink> {
  return razorpayRequest<RazorpayPaymentLink>("/payment_links", {
    method: "POST",
    body: JSON.stringify({
      amount,
      currency,
      notes,
      reference_id: referenceId,
      description,
      ...(expireBy ? { expire_by: Math.floor(expireBy.getTime() / 1000) } : {}),
    }),
  });
}

export async function fetchRazorpayPaymentLink(
  id: string
): Promise<RazorpayPaymentLink> {
  return razorpayRequest<RazorpayPaymentLink>(`/payment_links/${id}`, {
    method: "GET",
  });
}

export function verifyRazorpayWebhookSignature(
  rawBody: Buffer | string,
  signature: string
): boolean {
  const secret = apiConfig.getRazorpayWebhookSecret();
  const expected = crypto
    .createHmac("sha256", secret)
    .update(rawBody)
    .digest("hex");
  const a = Buffer.from(expected, "utf8");
  const b = Buffer.from(signature, "utf8");
  // Length check before timingSafeEqual (it throws on mismatched lengths).
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}

export function razorpayWebhookLogger() {
  return logger.child({ provider: "razorpay" });
}
