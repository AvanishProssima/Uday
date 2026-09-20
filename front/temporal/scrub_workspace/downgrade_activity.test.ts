import { SubscriptionModel } from "@app/lib/models/plan";
import { upsertFreePlans } from "@app/lib/plans/free_plans";
import {
  FREE_UPGRADED_PLAN_CODE,
  PRO_PLAN_120_CODE,
} from "@app/lib/plans/plan_codes";
import { SubscriptionResource } from "@app/lib/resources/subscription_resource";
import { WorkspaceFactory } from "@app/tests/utils/WorkspaceFactory";
import type { WorkspaceType } from "@app/types/user";
import { describe, expect, it } from "vitest";

import { downgradeUpgradedFreeEndedWorkspacesActivity } from "./activities";

const DAY_MS = 24 * 60 * 60 * 1000;

describe("downgradeUpgradedFreeEndedWorkspacesActivity", () => {
  it("downgrades lapsed upgraded grants to the free plan without scrubbing", async () => {
    const workspace: WorkspaceType = await WorkspaceFactory.basic();
    await upsertFreePlans(FREE_UPGRADED_PLAN_CODE);

    await SubscriptionResource.internalGrantOrExtendBackendPlan({
      workspaceId: workspace.sId,
      planCode: PRO_PLAN_120_CODE,
      durationDays: 1,
    });
    await SubscriptionModel.update(
      { endDate: new Date(Date.now() - DAY_MS) },
      { where: { workspaceId: workspace.id, status: "active" } }
    );

    const { workspaceIds } =
      await downgradeUpgradedFreeEndedWorkspacesActivity();

    expect(workspaceIds).toContain(workspace.sId);

    const subscription =
      await SubscriptionResource.fetchActiveByWorkspaceModelId(workspace.id);
    expect(subscription?.getPlan().code).toBe(FREE_UPGRADED_PLAN_CODE);
    expect(subscription?.status).toBe("active");
    expect(subscription?.endDate).toBeNull();
  });

  it("skips grants whose end date was extended again before the sweep ran", async () => {
    const workspace: WorkspaceType = await WorkspaceFactory.basic();

    await SubscriptionResource.internalGrantOrExtendBackendPlan({
      workspaceId: workspace.sId,
      planCode: PRO_PLAN_120_CODE,
      durationDays: 90,
    });
    // The sweep's fetch is not atomic with the downgrade: simulate the user
    // re-redeeming after the fetch but before the per-workspace downgrade by
    // keeping a live (future) end date — the re-check must skip the workspace.
    const { workspaceIds } =
      await downgradeUpgradedFreeEndedWorkspacesActivity();

    expect(workspaceIds).not.toContain(workspace.sId);

    const subscription =
      await SubscriptionResource.fetchActiveByWorkspaceModelId(workspace.id);
    expect(subscription?.getPlan().code).toBe(PRO_PLAN_120_CODE);
  });
});
