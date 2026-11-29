/**
 * Contract of a third-party platform adapter of the Cost & Architecture
 * dashboard (spec #505).
 *
 * An adapter reports what it could learn, and never turns "I could not find
 * out" into a number: a missing key is `not_configured`, a failed call is
 * `error`, and a quota is only present when the provider returned one.
 */

export type PlatformQuota = {
  used: number;
  limit: number;
  unit: string;
  /** ISO date, when the provider reports the quota's billing period. */
  periodStart: string | null;
  periodEnd: string | null;
};

export type PlatformDetailValue = string | number | boolean | null;

export type PlatformFetchResult =
  | {
      status: "success";
      quota: PlatformQuota | null;
      /** Credential-free facts kept for display and inspection. */
      details: Record<string, PlatformDetailValue>;
    }
  | { status: "not_configured" }
  | {
      /** `error` with a credential-free, single-line message. */
      status: "error";
      error: string;
    };

/** The one thing every HTTP adapter needs from `fetch`; tests pass a stub. */
export type PlatformFetchFn = (
  url: string,
  init: RequestInit
) => Promise<Response>;

export const PLATFORM_REQUEST_TIMEOUT_MS = 20_000;

/** A single line, free of newlines and capped in length, for stored errors. */
export function singleLine(text: string, maxLength = 300): string {
  const line = text.split("\n")[0].trim();
  return line.length > maxLength ? `${line.slice(0, maxLength)}…` : line;
}
