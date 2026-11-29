import type {
  PlatformDetailValue,
  PlatformFetchFn,
  PlatformFetchResult,
} from "@app/lib/api/costs/sources/platform_types";
import {
  PLATFORM_REQUEST_TIMEOUT_MS,
  singleLine,
} from "@app/lib/api/costs/sources/platform_types";
import { normalizeError } from "@app/types/shared/utils/error_utils";

/**
 * Browserless account usage for the Cost & Architecture dashboard (spec #505).
 *
 * Browserless documents the endpoint — GET /v1/account/usage, with the API
 * token as a query parameter, which is that API's own authentication scheme —
 * but not its response shape. So this adapter is deliberately shape-tolerant:
 * it looks for used / limit / remaining values under the names Browserless has
 * been seen to use, builds a quota only when two of the three are found, and
 * otherwise reports a successful call with no quota and the (sanitized) payload
 * for inspection. It never guesses a number.
 *
 * The token travels in the URL, so nothing here ever logs, stores or returns
 * the URL or a network error's detail.
 */

const BROWSERLESS_USAGE_URL = "https://api.browserless.io/v1/account/usage";

// Field names to try, normalized (lower-case, separators removed), best first.
const USED_FIELDS = [
  "used",
  "unitsused",
  "usageunits",
  "unitusage",
  "consumed",
];
const LIMIT_FIELDS = [
  "planunits",
  "unitsallowed",
  "allowance",
  "planlimit",
  "monthlyunits",
  "totalunits",
  "limit",
  "total",
];
const REMAINING_FIELDS = [
  "remaining",
  "remainingunits",
  "unitsremaining",
  "left",
];

// Keys that must never be stored, whatever the payload calls them.
const SENSITIVE_KEY_FRAGMENTS = [
  "token",
  "secret",
  "apikey",
  "authorization",
  "password",
];
const MAX_STORED_FIELDS = 40;
const MAX_STORED_STRING_LENGTH = 120;

function normalizeKey(key: string): string {
  return key.toLowerCase().replace(/[^a-z0-9]/g, "");
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/** The first finite number stored under one of `candidates`, in priority order. */
function findNumber(
  record: Record<string, unknown>,
  candidates: readonly string[]
): number | null {
  const valuesByNormalizedKey = new Map<string, unknown>();
  for (const [key, value] of Object.entries(record)) {
    valuesByNormalizedKey.set(normalizeKey(key), value);
  }
  for (const candidate of candidates) {
    const value = valuesByNormalizedKey.get(candidate);
    if (typeof value === "number" && Number.isFinite(value)) {
      return value;
    }
  }
  return null;
}

function isSensitive(key: string): boolean {
  const normalized = normalizeKey(key);
  return SENSITIVE_KEY_FRAGMENTS.some((fragment) =>
    normalized.includes(fragment)
  );
}

/**
 * Keep only short primitives from the payload, dropping sensitive-looking keys
 * and any string that contains the API token.
 */
function sanitizePayload(
  payload: unknown,
  apiKey: string
): Record<string, PlatformDetailValue> | null {
  if (!isRecord(payload)) {
    return null;
  }
  const sanitized: Record<string, PlatformDetailValue> = {};
  for (const [key, value] of Object.entries(payload)) {
    if (Object.keys(sanitized).length >= MAX_STORED_FIELDS) {
      break;
    }
    if (isSensitive(key)) {
      continue;
    }
    if (typeof value === "string") {
      if (!value.includes(apiKey)) {
        sanitized[key] = singleLine(value, MAX_STORED_STRING_LENGTH);
      }
    } else if (
      typeof value === "number" ||
      typeof value === "boolean" ||
      value === null
    ) {
      sanitized[key] = value;
    }
  }
  return sanitized;
}

/** The object to read usage fields from: the payload, or its single sub-object. */
function usageRecordOf(
  payload: Record<string, unknown>
): Record<string, unknown> {
  for (const key of ["usage", "data", "plan", "account"]) {
    const nested = payload[key];
    if (isRecord(nested)) {
      return { ...payload, ...nested };
    }
  }
  return payload;
}

/**
 * An error body's own message when it is JSON, else its raw text. The body
 * can only be read once, so the text is parsed rather than re-read.
 */
async function describeErrorBody(response: Response): Promise<string> {
  const text = await response.text().catch(() => "");
  let message: string | null = null;
  try {
    const body: unknown = JSON.parse(text);
    if (isRecord(body)) {
      const candidate = body.message ?? body.error;
      if (typeof candidate === "string") {
        message = candidate;
      }
    }
  } catch {
    // Not JSON: the raw text is the best description there is.
  }
  return message ?? text;
}

export type BrowserlessUsage =
  | { kind: "quota"; used: number; limit: number; unit: string }
  | { kind: "unrecognized" };

/** Pure: read a quota out of a usage payload without ever guessing. */
export function parseBrowserlessUsage(payload: unknown): BrowserlessUsage {
  if (!isRecord(payload)) {
    return { kind: "unrecognized" };
  }
  const record = usageRecordOf(payload);
  const used = findNumber(record, USED_FIELDS);
  const limit = findNumber(record, LIMIT_FIELDS);
  const remaining = findNumber(record, REMAINING_FIELDS);

  const unitValue = record.unit ?? record.units;
  const unit =
    typeof unitValue === "string" &&
    unitValue.length > 0 &&
    unitValue.length <= 16
      ? unitValue
      : "units";

  if (used !== null && limit !== null && limit > 0) {
    return { kind: "quota", used, limit, unit };
  }
  if (used !== null && remaining !== null) {
    return { kind: "quota", used, limit: used + remaining, unit };
  }
  if (limit !== null && remaining !== null && limit - remaining >= 0) {
    return { kind: "quota", used: limit - remaining, limit, unit };
  }
  return { kind: "unrecognized" };
}

export async function fetchBrowserlessUsage({
  apiKey,
  fetchFn,
}: {
  apiKey: string | null;
  fetchFn: PlatformFetchFn;
}): Promise<PlatformFetchResult> {
  if (apiKey === null) {
    return { status: "not_configured" };
  }

  let response: Response;
  try {
    response = await fetchFn(
      // SEC1 note: the token is a query parameter because that is how the
      // Browserless API authenticates; it is their credential, sent only to
      // them, and is never logged or stored here.
      `${BROWSERLESS_USAGE_URL}?token=${encodeURIComponent(apiKey)}`,
      {
        method: "GET",
        // Keep the URL out of any error detail a caller might log.
        redirect: "error",
        signal: AbortSignal.timeout(PLATFORM_REQUEST_TIMEOUT_MS),
      }
    );
  } catch (err) {
    // Message-only on purpose: a network error can echo the request URL.
    return {
      status: "error",
      error: `Browserless request failed (${normalizeError(err).name})`,
    };
  }

  if (!response.ok) {
    // Browserless answers 401 when the account is out of units, the same status
    // as a bad token; only its message tells them apart.
    const bodyText = await describeErrorBody(response);
    return {
      status: "error",
      error: singleLine(
        `Browserless returned HTTP ${response.status}${bodyText ? `: ${bodyText.split(apiKey).join("[redacted]")}` : ""}`
      ),
    };
  }

  const payload: unknown = await response.json().catch(() => null);
  const usage = parseBrowserlessUsage(payload);
  const details = sanitizePayload(payload, apiKey) ?? {};
  if (usage.kind === "quota") {
    return {
      status: "success",
      quota: {
        used: usage.used,
        limit: usage.limit,
        unit: usage.unit,
        periodStart: null,
        periodEnd: null,
      },
      details,
    };
  }
  return {
    status: "success",
    quota: null,
    details: { ...details, shapeRecognized: false },
  };
}
