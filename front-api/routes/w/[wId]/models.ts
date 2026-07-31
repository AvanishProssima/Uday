import { getModelsForAuth } from "@app/lib/model_tiers/enabled_models";
import type { GetEnabledModelsResponseType } from "@app/types/api/assistant/models";
import { workspaceApp } from "@front-api/middlewares/ctx";
import type { HandlerResult } from "@front-api/middlewares/utils";

// Mounted at /api/w/:wId/models.
const app = workspaceApp();

/** @ignoreswagger */
app.get("/", async (ctx): HandlerResult<GetEnabledModelsResponseType> => {
  const auth = ctx.get("auth");
  const result = await getModelsForAuth(auth);
  console.log(
    "[MODELS_DEBUG]",
    JSON.stringify({
      count: result.models.length,
      ids: result.models.map((m) => m.modelId),
      defaultId: result.defaultModel.modelId,
    })
  );
  return ctx.json(result);
});

export default app;
