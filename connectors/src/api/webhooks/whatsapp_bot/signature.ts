import { createHmac, timingSafeEqual } from "node:crypto";

const SIGNATURE_PREFIX = "sha256=";

/**
 * Verifies Meta's `X-Hub-Signature-256` header: HMAC-SHA256 over the RAW
 * request body bytes, hex-digested, under the `sha256=` prefix, keyed with
 * the app secret (WhatsApp Cloud API webhooks reference, research.md §6.2).
 *
 * Productized from the live-validated probe receiver
 * (.scratch/whatsapp/probe/probe.ts) — the byte-level contract (hex digest,
 * prefix shape, raw-body scope) was proven against Meta on the test number.
 *
 * Constant-time: the digest comparison runs through `timingSafeEqual`, with
 * the length check first because `timingSafeEqual` throws on unequal lengths.
 */
export function isHubSignatureValid(
  appSecret: string,
  signatureHeader: string,
  rawBody: Buffer
): boolean {
  if (!signatureHeader.startsWith(SIGNATURE_PREFIX)) {
    return false;
  }
  const expected = createHmac("sha256", appSecret)
    .update(rawBody)
    .digest("hex");
  const received = signatureHeader.slice(SIGNATURE_PREFIX.length);
  if (received.length !== expected.length) {
    return false;
  }
  return timingSafeEqual(
    Buffer.from(expected, "utf8"),
    Buffer.from(received, "utf8")
  );
}
