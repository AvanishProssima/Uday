/**
 * Grant the $120/mo tier (PRO_PLAN_120) to users, by email.
 *
 * For every ACTIVE membership of each listed user, the workspace's active
 * subscription is swapped to PRO_PLAN_120 (the previous subscription is ended
 * with a backend-only status, mirroring the Poké upgrade path). This is the
 * sanctioned grant path for a deployment with no payment provider wired:
 * Stripe checkout cannot run, so paid plans are assigned backend-only.
 *
 * The script also seeds the PRO_PLAN_120 plan row (same attributes as
 * `PRO_PLAN_120_DATA` in lib/plans/pro_plans.ts) — production never runs
 * `upsertProPlans`, so the row must be ensured here.
 *
 * Idempotent: users already on PRO_PLAN_120 (all workspaces) are reported and
 * skipped. Emails with no account yet are reported — user rows are created at
 * first login (keyed by the WorkOS identity), so a grant cannot be attached in
 * advance; re-run the script once the user has signed in.
 *
 * Run with:
 *   npx tsx scripts/grant_pro_plan_120.ts --emails a@x.com,b@x.com [--execute]
 * Without --execute the script only reports what it would change.
 */

import { PlanModel } from "@app/lib/models/plan";
import { PRO_PLAN_120_CODE } from "@app/lib/plans/plan_codes";
import { PRO_PLAN_120_DATA } from "@app/lib/plans/pro_plans";
import { MembershipResource } from "@app/lib/resources/membership_resource";
import { SubscriptionResource } from "@app/lib/resources/subscription_resource";
import { UserResource } from "@app/lib/resources/user_resource";
import { WorkspaceResource } from "@app/lib/resources/workspace_resource";
import type { Logger } from "@app/logger/logger";
import { makeScript } from "@app/scripts/helpers";

async function grantProPlan120ToUser(
  user: UserResource,
  execute: boolean,
  logger: Logger
): Promise<void> {
  const { memberships } = await MembershipResource.getActiveMemberships({
    users: [user],
  });
  if (memberships.length === 0) {
    logger.info({ email: user.email }, "No active membership: nothing to do");
    return;
  }

  for (const membership of memberships) {
    const [workspace] = await WorkspaceResource.fetchByModelIds([
      membership.workspaceId,
    ]);
    if (!workspace) {
      logger.error(
        { email: user.email, workspaceId: membership.workspaceId },
        "Workspace not found"
      );
      continue;
    }

    const activeSubscription =
      await SubscriptionResource.fetchActiveByWorkspaceModelId(workspace.id);
    if (activeSubscription?.getPlan().code === PRO_PLAN_120_CODE) {
      logger.info(
        { email: user.email, workspaceId: workspace.sId },
        "Already on PRO_PLAN_120: skipping"
      );
      continue;
    }

    logger.info(
      {
        email: user.email,
        workspaceId: workspace.sId,
        currentPlan: activeSubscription?.getPlan().code ?? null,
        execute,
      },
      execute
        ? "Swapping active subscription to PRO_PLAN_120"
        : "Would swap active subscription to PRO_PLAN_120"
    );

    if (execute) {
      await SubscriptionResource.internalSubscribeWorkspaceToFreePlan({
        workspaceId: workspace.sId,
        planCode: PRO_PLAN_120_CODE,
        endDate: null,
      });
    }
  }
}

makeScript(
  {
    emails: {
      type: "array",
      describe: "Email addresses to grant PRO_PLAN_120 to",
      demandOption: true,
    },
  },
  async ({ emails, execute }, logger) => {
    // Seed the plan row first (no-op when it already exists).
    if (execute) {
      await PlanModel.upsert(PRO_PLAN_120_DATA, { conflictFields: ["code"] });
      logger.info({ planCode: PRO_PLAN_120_CODE }, "Plan row ensured");
    } else {
      logger.info(
        { planCode: PRO_PLAN_120_CODE },
        "Would ensure the plan row exists"
      );
    }

    for (const email of emails) {
      const user = await UserResource.fetchByEmail(email);
      if (!user) {
        logger.error(
          { email },
          "No user with this email: user rows are created at first login. " +
            "Have the user sign in once, then re-run the script."
        );
        continue;
      }
      await grantProPlan120ToUser(user, execute, logger);
    }
  }
);
