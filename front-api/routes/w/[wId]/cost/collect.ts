import type { PostCostCollectResponseBody } from "@app/lib/api/costs/types";
import { launchCostCollectorWorkflow } from "@app/temporal/cost_collector/client";
import { workspaceApp } from "@front-api/middlewares/ctx";
import type { HandlerResult } from "@front-api/middlewares/utils";
import { apiError } from "@front-api/middlewares/utils";

// Mounted at /api/w/:wId/cost/collect. The admin + feature-flag gate is applied
// once by the parent sub-app.
const app = workspaceApp();

/** @ignoreswagger */
app.post("/", async (ctx): HandlerResult<PostCostCollectResponseBody> => {
  // The collection runs as a workflow, so the request returns as soon as it is
  // accepted and the dashboard shows the run's outcome when it lands.
  const launched = await launchCostCollectorWorkflow();
  if (launched.isErr()) {
    return apiError(
      ctx,
      {
        status_code: launched.error.type === "already_running" ? 409 : 500,
        api_error: {
          type:
            launched.error.type === "already_running"
              ? "invalid_request_error"
              : "internal_server_error",
          message: launched.error.message,
        },
      },
      launched.error
    );
  }

  return ctx.json({ started: true });
});

export default app;
