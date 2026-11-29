import type { PlatformFetchFn } from "@app/lib/api/costs/sources/platform_types";
import {
  fetchBrowserlessUsage,
  parseBrowserlessUsage,
} from "@app/lib/api/costs/sources/platforms/browserless";
import {
  countSandboxes,
  fetchE2bSandboxCounts,
} from "@app/lib/api/costs/sources/platforms/e2b";
import { fetchFirecrawlUsage } from "@app/lib/api/costs/sources/platforms/firecrawl";
import {
  countActiveUsers,
  fetchWorkOSUsers,
  WORKOS_MAU_WINDOW_MS,
} from "@app/lib/api/costs/sources/platforms/workos";
import { describe, expect, it, vi } from "vitest";

/**
 * The third-party platform adapters are tested at the HTTP / SDK boundary:
 * what they send, and what they make of what comes back. The rule they all
 * share — never turn "could not find out" into a number — is asserted for
 * each of them.
 */

const TOKEN = "sk-live-SECRET-TOKEN-VALUE";

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

/** A fetch stub that answers each call in turn and records what it was asked. */
function fetchAnswering(...answers: Array<Response | Error>) {
  const calls: Array<{ url: string; init: RequestInit }> = [];
  const fetchFn: PlatformFetchFn = vi.fn(async (url, init) => {
    calls.push({ url, init });
    const answer = answers.shift();
    if (answer === undefined) {
      throw new Error("no answer left for this call");
    }
    if (answer instanceof Error) {
      throw answer;
    }
    return answer;
  });
  return { fetchFn, calls };
}

describe("fetchFirecrawlUsage", () => {
  it("reports not configured when there is no key, without calling anything", async () => {
    const { fetchFn, calls } = fetchAnswering();

    const result = await fetchFirecrawlUsage({ apiKey: null, fetchFn });

    expect(result).toEqual({ status: "not_configured" });
    expect(calls).toHaveLength(0);
  });

  it("reads the team's credit usage with a bearer key", async () => {
    const { fetchFn, calls } = fetchAnswering(
      jsonResponse({
        success: true,
        data: {
          remainingCredits: 1000,
          planCredits: 500000,
          billingPeriodStart: "2026-11-01T00:00:00Z",
          billingPeriodEnd: "2026-11-30T23:59:59Z",
        },
      })
    );

    const result = await fetchFirecrawlUsage({ apiKey: TOKEN, fetchFn });

    expect(calls[0]?.url).toBe(
      "https://api.firecrawl.dev/v2/team/credit-usage"
    );
    expect(calls[0]?.init.method).toBe("GET");
    expect(calls[0]?.init.headers).toEqual({
      Authorization: `Bearer ${TOKEN}`,
    });
    expect(result).toEqual({
      status: "success",
      quota: {
        used: 499_000,
        limit: 500_000,
        unit: "credits",
        periodStart: "2026-11-01T00:00:00Z",
        periodEnd: "2026-11-30T23:59:59Z",
      },
      details: { remainingCredits: 1000, planCredits: 500000 },
    });
  });

  it("never reports a negative usage when top-ups exceed the plan", async () => {
    const { fetchFn } = fetchAnswering(
      jsonResponse({
        success: true,
        data: { remainingCredits: 600_000, planCredits: 500_000 },
      })
    );

    const result = await fetchFirecrawlUsage({ apiKey: TOKEN, fetchFn });

    expect(result.status === "success" && result.quota?.used).toBe(0);
  });

  it("reports an HTTP error by status, without inventing a quota", async () => {
    const { fetchFn } = fetchAnswering(jsonResponse({ success: false }, 401));

    const result = await fetchFirecrawlUsage({ apiKey: TOKEN, fetchFn });

    expect(result).toEqual({
      status: "error",
      error: "Firecrawl returned HTTP 401",
    });
  });

  it("reports a response it does not understand instead of guessing", async () => {
    const { fetchFn } = fetchAnswering(jsonResponse({ data: { credits: 5 } }));

    const result = await fetchFirecrawlUsage({ apiKey: TOKEN, fetchFn });

    expect(result).toEqual({
      status: "error",
      error: "Firecrawl credit usage response did not match the expected shape",
    });
  });

  it("reports a network failure without leaking the key", async () => {
    const { fetchFn } = fetchAnswering(
      new TypeError(`fetch failed for https://api.firecrawl.dev?key=${TOKEN}`)
    );

    const result = await fetchFirecrawlUsage({ apiKey: TOKEN, fetchFn });

    expect(result).toEqual({
      status: "error",
      error: "Firecrawl request failed (TypeError)",
    });
  });
});

describe("parseBrowserlessUsage", () => {
  it("reads used and allowance", () => {
    expect(parse({ used: 118, planUnits: 6000 })).toEqual({
      kind: "quota",
      used: 118,
      limit: 6000,
      unit: "units",
    });
  });

  it("reads a nested usage object with snake_case names", () => {
    expect(
      parse({ usage: { units_used: 5882, units_remaining: 118 } })
    ).toEqual({ kind: "quota", used: 5882, limit: 6000, unit: "units" });
  });

  it("derives used from allowance and remaining", () => {
    expect(parse({ plan: { allowance: 6000, remaining: 118 } })).toEqual({
      kind: "quota",
      used: 5882,
      limit: 6000,
      unit: "units",
    });
  });

  it("keeps the provider's own unit name", () => {
    expect(
      parse({ used: 3, limit: 100, unit: "browser minutes" })
    ).toMatchObject({
      kind: "quota",
      unit: "browser minutes",
    });
  });

  it("refuses to guess when fewer than two of the values are present", () => {
    expect(parse({ used: 118 })).toEqual({ kind: "unrecognized" });
    expect(parse({ units: "1,182" })).toEqual({ kind: "unrecognized" });
    expect(parse({ foo: "bar" })).toEqual({ kind: "unrecognized" });
    expect(parse([1, 2, 3])).toEqual({ kind: "unrecognized" });
    expect(parse(null)).toEqual({ kind: "unrecognized" });
  });

  function parse(payload: unknown) {
    return parseBrowserlessUsage(payload);
  }
});

describe("fetchBrowserlessUsage", () => {
  const USAGE_URL = `https://api.browserless.io/v1/account/usage?token=${TOKEN}`;

  it("reports not configured when there is no key", async () => {
    const { fetchFn, calls } = fetchAnswering();

    expect(await fetchBrowserlessUsage({ apiKey: null, fetchFn })).toEqual({
      status: "not_configured",
    });
    expect(calls).toHaveLength(0);
  });

  it("sends the token the way Browserless's API authenticates, and refuses redirects", async () => {
    const { fetchFn, calls } = fetchAnswering(
      jsonResponse({ used: 5882, planUnits: 6000 })
    );

    const result = await fetchBrowserlessUsage({ apiKey: TOKEN, fetchFn });

    // Browserless takes the API token as a query parameter (its documented
    // scheme), so the request must not be redirectable away with it.
    expect(calls[0]?.url).toBe(USAGE_URL);
    expect(calls[0]?.init.redirect).toBe("error");
    expect(result).toMatchObject({
      status: "success",
      quota: { used: 5882, limit: 6000, unit: "units" },
    });
  });

  it("reports a successful read it cannot read a quota out of, with the payload for inspection", async () => {
    const { fetchFn } = fetchAnswering(
      jsonResponse({
        plan: "free",
        units: "1,182",
        browserTimeUnits: 40,
        token: TOKEN,
      })
    );

    const result = await fetchBrowserlessUsage({ apiKey: TOKEN, fetchFn });

    expect(result).toMatchObject({
      status: "success",
      quota: null,
    });
    if (result.status === "success") {
      expect(result.details).toEqual({
        plan: "free",
        units: "1,182",
        browserTimeUnits: 40,
        shapeRecognized: false,
      });
    }
  });

  it("never stores sensitive-looking fields or any string containing the token", async () => {
    const { fetchFn } = fetchAnswering(
      jsonResponse({
        apiKey: "should-not-be-stored",
        authorization: "should-not-be-stored",
        echoed: `bad echo ${TOKEN}`,
        safe: "kept",
        nested: { not: "kept" },
      })
    );

    const result = await fetchBrowserlessUsage({ apiKey: TOKEN, fetchFn });

    expect(result.status === "success" && result.details).toEqual({
      safe: "kept",
      shapeRecognized: false,
    });
  });

  it("tells an exhausted account from a bad token, since both answer 401", async () => {
    const { fetchFn } = fetchAnswering(
      jsonResponse(
        { message: "units usage limit reached for the free plan" },
        401
      )
    );

    const result = await fetchBrowserlessUsage({ apiKey: TOKEN, fetchFn });

    expect(result).toEqual({
      status: "error",
      error:
        "Browserless returned HTTP 401: units usage limit reached for the free plan",
    });
  });

  it("reports a network failure without leaking the token that travels in the URL", async () => {
    const { fetchFn } = fetchAnswering(
      new TypeError(`fetch failed: ${USAGE_URL}`)
    );

    const result = await fetchBrowserlessUsage({ apiKey: TOKEN, fetchFn });

    expect(result).toEqual({
      status: "error",
      error: "Browserless request failed (TypeError)",
    });
  });
});

describe("fetchE2bSandboxCounts", () => {
  it("counts running and paused sandboxes and reports no quota", async () => {
    const listSandboxStates = vi.fn(async () => [
      "running",
      "running",
      "paused",
      undefined,
    ]);

    const result = await fetchE2bSandboxCounts({ listSandboxStates });

    expect(result).toEqual({
      status: "success",
      quota: null,
      details: { runningSandboxes: 3, pausedSandboxes: 1 },
    });
  });

  it("reports an empty account as zero, not as an error", async () => {
    expect(countSandboxes([])).toEqual({ runningCount: 0, pausedCount: 0 });
  });

  it("reports a failed listing as an error, not as zero sandboxes", async () => {
    const result = await fetchE2bSandboxCounts({
      listSandboxStates: vi.fn(async () => {
        throw new Error("boom");
      }),
    });

    expect(result).toEqual({
      status: "error",
      error: "E2B sandbox listing failed (Error)",
    });
  });
});

describe("countActiveUsers", () => {
  const NOW_MS = Date.parse("2026-11-28T12:00:00Z");

  it("counts users whose last sign-in falls in the window", () => {
    expect(
      countActiveUsers(
        [
          "2026-11-28T10:00:00Z",
          "2026-11-01T00:00:00Z",
          // Just inside the 30-day window.
          new Date(NOW_MS - WORKOS_MAU_WINDOW_MS + 60_000).toISOString(),
          // Just outside it.
          new Date(NOW_MS - WORKOS_MAU_WINDOW_MS - 60_000).toISOString(),
          null,
          undefined,
          "not a date",
        ],
        { nowMs: NOW_MS, windowMs: WORKOS_MAU_WINDOW_MS }
      )
    ).toEqual({ users: 7, mau: 3 });
  });
});

describe("fetchWorkOSUsers", () => {
  const NOW_MS = Date.parse("2026-11-28T12:00:00Z");

  it("follows every page of users and reports counts with no assumed quota", async () => {
    const listUsers = vi.fn(
      async (args: { limit: number; after?: string }) => ({
        data:
          args.after === undefined
            ? [
                { last_sign_in_at: "2026-11-27T10:00:00Z" },
                { last_sign_in_at: "2026-01-01T10:00:00Z" },
              ]
            : [
                { last_sign_in_at: null },
                { last_sign_in_at: "2026-11-15T10:00:00Z" },
              ],
        // The SDK returns a null cursor on the last page (observed live).
        listMetadata: {
          after: args.after === undefined ? "page-2" : null,
        },
      })
    );

    const result = await fetchWorkOSUsers({
      listUsers,
      nowMs: NOW_MS,
      mauLimit: null,
    });

    expect(listUsers).toHaveBeenCalledTimes(2);
    expect(listUsers).toHaveBeenNthCalledWith(1, { limit: 100 });
    expect(listUsers).toHaveBeenNthCalledWith(2, {
      limit: 100,
      after: "page-2",
    });
    expect(result).toEqual({
      status: "success",
      quota: null,
      details: { users: 4, monthlyActiveUsers: 2, mauWindowDays: 30 },
    });
  });

  it("builds a quota only when the operator configured an active-user limit", async () => {
    const result = await fetchWorkOSUsers({
      listUsers: vi.fn(async () => ({
        data: [{ last_sign_in_at: "2026-11-27T10:00:00Z" }],
        listMetadata: {},
      })),
      nowMs: NOW_MS,
      mauLimit: 25,
    });

    expect(result.status === "success" && result.quota).toEqual({
      used: 1,
      limit: 25,
      unit: "MAU",
      periodStart: "2026-10-29",
      periodEnd: null,
    });
  });

  it("reports a failed listing as an error, not as zero users", async () => {
    const result = await fetchWorkOSUsers({
      listUsers: vi.fn(async () => {
        throw new Error("boom");
      }),
      nowMs: NOW_MS,
      mauLimit: null,
    });

    expect(result).toEqual({
      status: "error",
      error: "WorkOS user listing failed (Error)",
    });
  });
});
