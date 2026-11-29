import type {
  PlatformFetchFn,
  PlatformFetchResult,
} from "@app/lib/api/costs/sources/platform_types";
import { PLATFORM_REQUEST_TIMEOUT_MS } from "@app/lib/api/costs/sources/platform_types";
import { normalizeError } from "@app/types/shared/utils/error_utils";
import { z } from "zod";

/**
 * Firecrawl team credit usage for the Cost & Architecture dashboard (spec #505).
 *
 * Endpoint and field names follow Firecrawl's published API definition:
 * GET /v2/team/credit-usage with a bearer API key, returning
 * `data.remainingCredits`, `data.planCredits` and the billing period.
 */

const FIRECRAWL_CREDIT_USAGE_URL =
  "https://api.firecrawl.dev/v2/team/credit-usage";

const CreditUsageResponseSchema = z.object({
  success: z.boolean(),
  data: z.object({
    remainingCredits: z.number(),
    planCredits: z.number(),
    billingPeriodStart: z.string().nullable().optional(),
    billingPeriodEnd: z.string().nullable().optional(),
  }),
});

export async function fetchFirecrawlUsage({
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
    response = await fetchFn(FIRECRAWL_CREDIT_USAGE_URL, {
      method: "GET",
      headers: { Authorization: `Bearer ${apiKey}` },
      signal: AbortSignal.timeout(PLATFORM_REQUEST_TIMEOUT_MS),
    });
  } catch (err) {
    // Deliberately message-only: a network error can echo the request URL.
    return {
      status: "error",
      error: `Firecrawl request failed (${normalizeError(err).name})`,
    };
  }

  if (!response.ok) {
    return {
      status: "error",
      error: `Firecrawl returned HTTP ${response.status}`,
    };
  }

  const parsed = CreditUsageResponseSchema.safeParse(
    await response.json().catch(() => null)
  );
  if (!parsed.success) {
    return {
      status: "error",
      error: "Firecrawl credit usage response did not match the expected shape",
    };
  }

  const usage = parsed.data.data;
  return {
    status: "success",
    quota: {
      // Remaining can exceed the plan (top-ups, coupons): used is never negative.
      used: Math.max(usage.planCredits - usage.remainingCredits, 0),
      limit: usage.planCredits,
      unit: "credits",
      periodStart: usage.billingPeriodStart ?? null,
      periodEnd: usage.billingPeriodEnd ?? null,
    },
    details: {
      remainingCredits: usage.remainingCredits,
      planCredits: usage.planCredits,
    },
  };
}
