import {
  CostDashboardQuerySchema,
  getCostDashboard,
} from "@app/lib/api/costs/dashboard";
import type { GetCostDashboardResponseBody } from "@app/lib/api/costs/types";
import { workspaceApp } from "@front-api/middlewares/ctx";
import { ensureIsAdmin } from "@front-api/middlewares/ensure_role";
import type { HandlerResult } from "@front-api/middlewares/utils";
import { validate } from "@front-api/middlewares/validator";
import { withFeatureFlag } from "@front-api/middlewares/with_feature_flag";

import collect from "./collect";
import manualEntries from "./manual-entries";

// Mounted at /api/w/:wId/cost. workspaceAuth is applied by the parent workspace
// sub-app. Everything here is admin-only and visible only in workspaces holding
// the operator feature flag: the payload is the platform's own bill.
const app = workspaceApp();

app.use("*", ensureIsAdmin(), withFeatureFlag("cost_dashboard"));

/** @ignoreswagger */
app.get(
  "/",
  validate("query", CostDashboardQuerySchema),
  async (ctx): HandlerResult<GetCostDashboardResponseBody> => {
    const { days } = ctx.req.valid("query");

    const dashboard = await getCostDashboard({ days });

    return ctx.json(dashboard);
  }
);

app.route("/collect", collect);
app.route("/manual-entries", manualEntries);

export default app;
