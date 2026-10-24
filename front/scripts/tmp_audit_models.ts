import { Authenticator } from "@app/lib/auth";
import { getModelsForAuth } from "@app/lib/model_tiers/enabled_models";
import { makeScript } from "@app/scripts/helpers";

// Read-only diagnostic: prints exactly what GET /api/w/:wId/models returns —
// the same getModelsForAuth call the route makes — for a workspace sId.
makeScript(
  {
    workspaceId: {
      type: "string",
      demandOption: true,
    },
  },
  async ({ workspaceId }, logger) => {
    const auth = await Authenticator.internalAdminForWorkspace(workspaceId, {
      dangerouslyRequestAllGroups: true,
    });
    const { models, defaultModel } = await getModelsForAuth(auth);
    const bedrock = models.filter((m) => m.providerId === "bedrock");
    const selectable = models.filter((m) => m.isSelectable);
    logger.info({
      workspaceId,
      total: models.length,
      selectable: selectable.length,
      bedrockCount: bedrock.length,
      defaultModel: defaultModel.modelId,
    });
    console.log(
      "providerIds:",
      [...new Set(models.map((m) => m.providerId))].sort().join(",")
    );
    console.log(
      "bedrock ids:",
      bedrock
        .map((m) => m.modelId)
        .sort()
        .join(",")
    );
  },
  { skipWithoutExecute: true }
);
