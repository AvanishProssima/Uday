import {
  isEnterprisePlanPrefix,
  isProPlanPrefix,
  PRO_PLAN_120_CODE,
} from "@app/lib/plans/plan_codes";
import { isMembershipSeatType, SEAT_TYPE_ORDER } from "@app/types/memberships";

/**
 * Per-user workspace-count caps by paid tier (operator decision 2026-09-10):
 *
 *   - free            1 workspace  (default: no paid plan, no paid seat)
 *   - pro   ($30/mo)  2 workspaces (PRO_PLAN_SEAT_29 and the wider PRO_* family,
 *                                   or a pro/pro_yearly seat)
 *   - max  ($120/mo) 10 workspaces (PRO_PLAN_120, a max/max_yearly/workspace
 *                                   seat, or any enterprise plan)
 *
 * A user's tier is the HIGHEST tier across two independent signals:
 *   1. the seat type of each of their active memberships (what a user buys in
 *      the self-serve seat checkout: Pro = $30/mo, Max = $120/mo billed
 *      yearly), and
 *   2. the active subscription plan of each workspace they belong to (what an
 *      operator grants backend-only — the only paid path in a deployment with
 *      no payment provider).
 * Taking the max keeps both grant paths meaningful regardless of which one is
 * in use. (The create-new-workspace route further scopes the plan signal and
 * the quota count to workspaces the user administers — a paid plan belongs to
 * the workspace's admins, not to invited members.)
 */
export const WORKSPACE_COUNT_LIMITS = {
  free: 1,
  pro: 2,
  max: 10,
} as const;

export type WorkspaceCountTier = keyof typeof WORKSPACE_COUNT_LIMITS;

const TIER_ORDER: Record<WorkspaceCountTier, number> = {
  free: 0,
  pro: 1,
  max: 2,
};

export function maxWorkspacesForTier(tier: WorkspaceCountTier): number {
  return WORKSPACE_COUNT_LIMITS[tier];
}

/**
 * Map a membership seat type to the workspace-count tier. Monthly and yearly
 * variants of a seat share a tier (`SEAT_TYPE_ORDER`); the `workspace`
 * (platform/enterprise) seat counts as the top tier.
 */
export function workspaceCountTierForSeatType(
  seatType: string | null | undefined
): WorkspaceCountTier {
  if (!seatType || !isMembershipSeatType(seatType)) {
    return "free";
  }
  const order = SEAT_TYPE_ORDER[seatType];
  if (order >= SEAT_TYPE_ORDER.max) {
    return "max";
  }
  if (order >= SEAT_TYPE_ORDER.pro) {
    return "pro";
  }
  return "free";
}

/**
 * Map a workspace subscription plan code to the workspace-count tier. Only
 * paid plan families lift the cap: PRO_PLAN_120 is the $120/mo tier, the rest
 * of the PRO_* family is the $30/mo tier, and enterprise plans get the top
 * tier. Free and credit-priced plans derive their users' entitlement from the
 * seat-type signal instead.
 */
export function workspaceCountTierForPlanCode(
  planCode: string | null | undefined
): WorkspaceCountTier {
  if (!planCode) {
    return "free";
  }
  if (planCode === PRO_PLAN_120_CODE) {
    return "max";
  }
  if (isEnterprisePlanPrefix(planCode)) {
    return "max";
  }
  if (isProPlanPrefix(planCode)) {
    return "pro";
  }
  return "free";
}

export function highestWorkspaceCountTier(
  tiers: Iterable<WorkspaceCountTier>
): WorkspaceCountTier {
  let best: WorkspaceCountTier = "free";
  for (const tier of tiers) {
    if (TIER_ORDER[tier] > TIER_ORDER[best]) {
      best = tier;
    }
  }
  return best;
}
