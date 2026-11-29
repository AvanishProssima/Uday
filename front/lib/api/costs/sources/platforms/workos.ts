import type {
  PlatformDetailValue,
  PlatformFetchResult,
} from "@app/lib/api/costs/sources/platform_types";
import { normalizeError } from "@app/types/shared/utils/error_utils";

/**
 * WorkOS user counts for the Cost & Architecture dashboard (spec #505).
 *
 * WorkOS bills AuthKit per monthly active user, but its API exposes neither
 * that number nor the plan's allowance: it only lists users with their last
 * sign-in time. So this adapter reports the user count and a monthly-active
 * figure derived from sign-ins in the last 30 days, and builds a quota only
 * when an active-user limit is configured — never an assumed one.
 */

const USERS_PAGE_SIZE = 100;

// A hard stop: 2,000 pages is 200,000 users.
const MAX_PAGES = 2_000;

export const WORKOS_MAU_WINDOW_MS = 30 * 24 * 60 * 60 * 1_000;

export type WorkOSUserPage = {
  data: Array<{ last_sign_in_at?: string | null }>;
  // Typed `string | undefined` by the SDK but null arrives on the last page.
  listMetadata: { after?: string | null };
};

export type WorkOSUserLister = (args: {
  limit: number;
  after?: string;
}) => Promise<WorkOSUserPage>;

/** Pure: derive user and monthly-active counts from sign-in timestamps. */
export function countActiveUsers(
  lastSignInAtValues: readonly (string | null | undefined)[],
  { nowMs, windowMs }: { nowMs: number; windowMs: number }
): { users: number; mau: number } {
  const cutoffMs = nowMs - windowMs;
  return lastSignInAtValues.reduce(
    (counts, lastSignInAt) => {
      if (lastSignInAt === undefined || lastSignInAt === null) {
        return counts;
      }
      const lastSignInMs = Date.parse(lastSignInAt);
      return Number.isFinite(lastSignInMs) && lastSignInMs >= cutoffMs
        ? { users: counts.users, mau: counts.mau + 1 }
        : counts;
    },
    { users: lastSignInAtValues.length, mau: 0 }
  );
}

export async function fetchWorkOSUsers({
  listUsers,
  nowMs,
  mauLimit,
}: {
  listUsers: WorkOSUserLister;
  nowMs: number;
  /** Configured active-user allowance, when the operator has set one. */
  mauLimit: number | null;
}): Promise<PlatformFetchResult> {
  const lastSignInAtValues: (string | null | undefined)[] = [];
  try {
    let after: string | null | undefined;
    let pageCount = 0;
    do {
      const page = await listUsers(
        after ? { limit: USERS_PAGE_SIZE, after } : { limit: USERS_PAGE_SIZE }
      );
      lastSignInAtValues.push(...page.data.map((user) => user.last_sign_in_at));
      // The SDK types the cursor as `string | undefined` but returns null on
      // the last page; a truthy check ends on both. A strict `!== undefined`
      // loops to the page cap re-reading the final page (observed live:
      // the first production run pinned the activity for minutes on it).
      after = page.listMetadata.after ?? null;
      pageCount += 1;
    } while (after !== null && pageCount < MAX_PAGES);
  } catch (err) {
    return {
      status: "error",
      error: `WorkOS user listing failed (${normalizeError(err).name})`,
    };
  }

  const { users, mau } = countActiveUsers(lastSignInAtValues, {
    nowMs,
    windowMs: WORKOS_MAU_WINDOW_MS,
  });
  const details: Record<string, PlatformDetailValue> = {
    users,
    monthlyActiveUsers: mau,
    mauWindowDays: 30,
  };
  if (mauLimit === null) {
    return { status: "success", quota: null, details };
  }
  return {
    status: "success",
    quota: {
      used: mau,
      limit: mauLimit,
      unit: "MAU",
      periodStart: new Date(nowMs - WORKOS_MAU_WINDOW_MS)
        .toISOString()
        .slice(0, 10),
      periodEnd: null,
    },
    details: { ...details, mauLimit },
  };
}
