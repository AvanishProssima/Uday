import { createAndTrackMembership } from "@app/lib/api/membership";
import { getUserFromSession } from "@app/lib/iam/session";
import { createWorkspace } from "@app/lib/iam/workspaces";
import {
  highestWorkspaceCountTier,
  maxWorkspacesForTier,
  type WorkspaceCountTier,
  workspaceCountTierForPlanCode,
  workspaceCountTierForSeatType,
} from "@app/lib/plans/workspace_limits";
import { MembershipResource } from "@app/lib/resources/membership_resource";
import { SubscriptionResource } from "@app/lib/resources/subscription_resource";
import { UserResource } from "@app/lib/resources/user_resource";
import { sessionApp } from "@front-api/middlewares/ctx";
import { apiError } from "@front-api/middlewares/utils";

import { sessionAuth } from "../middlewares/session_auth";

export const createNewWorkspaceApp = sessionApp();

createNewWorkspaceApp.use("*", sessionAuth);

createNewWorkspaceApp.post("/", async (ctx) => {
  const session = ctx.get("session");

  const user = await getUserFromSession(session);
  if (!user) {
    return apiError(ctx, {
      status_code: 401,
      api_error: {
        type: "invalid_request_error",
        message: "The user is not found.",
      },
    });
  }

  const u = await UserResource.fetchByModelId(user.id);
  if (!u) {
    return apiError(ctx, {
      status_code: 404,
      api_error: { type: "user_not_found", message: "The user was not found." },
    });
  }

  // Per-user workspace-count cap by paid tier (operator decision 2026-09-10):
  // 1 by default, 2 on the $30/mo tier, 10 on the $120/mo tier — see
  // lib/plans/workspace_limits.ts.
  //
  // The cap counts the workspaces the user OWNS (admin role) — the ones this
  // endpoint creates (as admin); workspaces they were merely invited into
  // neither consume the quota nor contribute their plan to the entitlement (a
  // paid plan belongs to the workspace's admins, not to every member). Paid
  // SEATS still count from any membership: a seat is the member's own
  // purchase.
  const { memberships } = await MembershipResource.getActiveMemberships({
    users: [u],
  });
  const tiers: WorkspaceCountTier[] = memberships.map((m) =>
    workspaceCountTierForSeatType(m.seatType)
  );
  const ownedWorkspaceIds = new Set(
    memberships.filter((m) => m.role === "admin").map((m) => m.workspaceId)
  );
  for (const workspaceId of ownedWorkspaceIds) {
    const subscription =
      await SubscriptionResource.fetchActiveByWorkspaceModelId(workspaceId);
    if (subscription) {
      tiers.push(workspaceCountTierForPlanCode(subscription.getPlan().code));
    }
  }
  const maxWorkspaces = maxWorkspacesForTier(highestWorkspaceCountTier(tiers));

  const ownedWorkspacesCount = user.workspaces.filter(
    (ws) => ws.role === "admin"
  ).length;

  if (ownedWorkspacesCount >= maxWorkspaces) {
    return apiError(ctx, {
      status_code: 400,
      api_error: {
        type: "plan_limit_error",
        message:
          `You have reached your plan's limit of ${maxWorkspaces} ` +
          `workspace${maxWorkspaces > 1 ? "s" : ""}. ` +
          `Upgrade your plan to create more workspaces.`,
      },
    });
  }

  const workspace = await createWorkspace(session);

  await createAndTrackMembership({
    user: u,
    workspace,
    role: "admin",
    origin: "invited",
  });

  return ctx.json({ sId: workspace.sId });
});
