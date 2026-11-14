import { getOrCreateWorkOSOrganization } from "@app/lib/api/workos/organization";
import { upsertFreePlans } from "@app/lib/plans/free_plans";
import {
  FREE_BYOK_PLAN_CODE,
  FREE_UPGRADED_PLAN_CODE,
  isUpgraded,
} from "@app/lib/plans/plan_codes";
import { SubscriptionResource } from "@app/lib/resources/subscription_resource";
import logger from "@app/logger/logger";
import { isDevelopment } from "@app/types/shared/env";
import { workspaceApp } from "@front-api/middlewares/ctx";
import { ensureHasWorkspacePermission } from "@front-api/middlewares/ensure_role";
import type { HandlerResult } from "@front-api/middlewares/utils";
import { apiError } from "@front-api/middlewares/utils";

export type PostChooseFreeResponseBody = {
  success: boolean;
};

// Mounted under /api/w/:wId/subscriptions/choose-free. The plan-selection
// screen's Free button: re-subscribes a locked (lapsed) workspace to the
// same free plan a fresh workspace gets, so the user can get back into the
// product without paying. Idempotent when the workspace is already usable.
const app = workspaceApp();

/** @ignoreswagger */

app.post(
  "/",
  ensureHasWorkspacePermission(
    "admin",
    "billing",
    "You need billing access to manage billing settings, invoices, and payment methods."
  ),
  async (ctx): HandlerResult<PostChooseFreeResponseBody> => {
    const auth = ctx.get("auth");
    const workspace = auth.getNonNullableWorkspace();

    try {
      const current = auth.getNonNullableSubscriptionResource();
      if (current.getPlan().limits.canUseProduct) {
        // Already usable (fresh signup on Free Trial, or an active paid
        // pack): choosing Free is a no-op.
        return ctx.json({ success: true });
      }

      // A lapsed pack resolves to FREE_NO_PLAN (canUseProduct=false).
      // Restore the usable free tier — the same plan choice a new
      // workspace gets at creation.
      const planCode = isDevelopment()
        ? FREE_BYOK_PLAN_CODE
        : FREE_UPGRADED_PLAN_CODE;
      await upsertFreePlans();
      const newSubscription =
        await SubscriptionResource.internalSubscribeWorkspaceToFreePlan({
          workspaceId: workspace.sId,
          planCode,
          endDate: null,
        });

      if (isUpgraded(newSubscription.getPlan())) {
        const orgRes = await getOrCreateWorkOSOrganization(workspace);
        if (orgRes.isErr()) {
          logger.error(
            { error: orgRes.error, workspaceId: workspace.sId },
            "Failed to ensure WorkOS organization on choose-free"
          );
        }
      }

      return ctx.json({ success: true });
    } catch (error) {
      logger.error(
        { error, workspaceId: workspace.sId },
        "Error while choosing the free plan"
      );
      return apiError(ctx, {
        status_code: 500,
        api_error: {
          type: "internal_server_error",
          message: "Error while choosing the free plan",
        },
      });
    }
  }
);

export default app;
