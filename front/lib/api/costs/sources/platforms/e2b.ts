import type { PlatformFetchResult } from "@app/lib/api/costs/sources/platform_types";
import { normalizeError } from "@app/types/shared/utils/error_utils";

/**
 * E2B sandbox activity for the Cost & Architecture dashboard (spec #505).
 *
 * The installed E2B SDK exposes no usage or billing endpoint (verified against
 * its bundled API definition: sandboxes, teams, templates and metrics only), so
 * this adapter reports how many sandboxes exist right now and deliberately no
 * quota. A "sandbox-hours" figure would be invented.
 */

// A hard stop: the platform never has thousands of live sandboxes.
const MAX_SANDBOXES_COUNTED = 5_000;

/** Lists the state of every sandbox the account currently has. */
export type E2bSandboxStateLister = () => Promise<(string | undefined)[]>;

export type E2bSandboxCounts = {
  runningCount: number;
  pausedCount: number;
};

/** Pure: count sandbox states out of what the SDK lists. */
export function countSandboxes(
  states: readonly (string | undefined)[]
): E2bSandboxCounts {
  return states.reduce<E2bSandboxCounts>(
    (counts, state) =>
      state === "paused"
        ? {
            runningCount: counts.runningCount,
            pausedCount: counts.pausedCount + 1,
          }
        : {
            runningCount: counts.runningCount + 1,
            pausedCount: counts.pausedCount,
          },
    { runningCount: 0, pausedCount: 0 }
  );
}

export async function fetchE2bSandboxCounts({
  listSandboxStates,
}: {
  listSandboxStates: E2bSandboxStateLister;
}): Promise<PlatformFetchResult> {
  let states: (string | undefined)[];
  try {
    states = await listSandboxStates();
  } catch (err) {
    return {
      status: "error",
      error: `E2B sandbox listing failed (${normalizeError(err).name})`,
    };
  }
  const counts = countSandboxes(states.slice(0, MAX_SANDBOXES_COUNTED));
  return {
    status: "success",
    quota: null,
    details: {
      runningSandboxes: counts.runningCount,
      pausedSandboxes: counts.pausedCount,
    },
  };
}
