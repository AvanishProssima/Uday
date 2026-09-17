import { getAvailabilityOfInternalMCPServerById } from "@app/lib/actions/mcp_internal_actions/constants";
import {
  buildAuditLogTarget,
  emitAuditLogEvent,
  getAuditLogContext,
} from "@app/lib/api/audit/workos_audit";
import { MCPServerViewResource } from "@app/lib/resources/mcp_server_view_resource";
import type { SpaceKind } from "@app/types/space";
import { workspaceApp } from "@front-api/middlewares/ctx";
import { ensureIsAdmin } from "@front-api/middlewares/ensure_role";
import type { HandlerResult } from "@front-api/middlewares/utils";
import { apiError } from "@front-api/middlewares/utils";
import { validate } from "@front-api/middlewares/validator";
import { withSpace } from "@front-api/middlewares/with_space";
import { z } from "zod";

const ParamsSchema = z.object({
  svId: z.string(),
});

export type DeleteMCPServerViewResponseBody = {
  deleted: boolean;
};

// Mounted under /api/w/:wId/spaces/:spaceId/mcp_views/:svId.
const app = workspaceApp();

/** @ignoreswagger */
app.delete(
  "/",
  validate("param", ParamsSchema),
  ensureIsAdmin(),
  withSpace({ requireCanReadOrAdministrate: true }),
  async (ctx): HandlerResult<DeleteMCPServerViewResponseBody> => {
    const auth = ctx.get("auth");
    const space = ctx.get("space");
    const { svId: serverViewId } = ctx.req.valid("param");

    const mcpServerView = await MCPServerViewResource.fetchById(
      auth,
      serverViewId
    );
    if (!mcpServerView || mcpServerView.space.id !== space.id) {
      return apiError(ctx, {
        status_code: 404,
        api_error: {
          type: "data_source_not_found",
          message: "MCP Server View not found",
        },
      });
    }

    const allowedSpaceKinds: SpaceKind[] = ["regular", "global"];
    if (!allowedSpaceKinds.includes(space.kind)) {
      return apiError(ctx, {
        status_code: 400,
        api_error: {
          type: "invalid_request_error",
          message:
            "Can only delete MCP Server Views from regular or global spaces.",
        },
      });
    }

    // Auto internal tools are available to every workspace by design; their global-space
    // views are created automatically (just in time) and would be recreated on the next
    // read, so deleting them is not allowed.
    if (
      space.kind === "global" &&
      mcpServerView.serverType === "internal" &&
      mcpServerView.internalMCPServerId &&
      getAvailabilityOfInternalMCPServerById(
        mcpServerView.internalMCPServerId
      ) !== "manual"
    ) {
      return apiError(ctx, {
        status_code: 400,
        api_error: {
          type: "invalid_request_error",
          message: "Auto tools cannot be removed from the company space.",
        },
      });
    }

    await mcpServerView.delete(auth, { hardDelete: true });

    void emitAuditLogEvent({
      auth,
      action: "space.tool_removed",
      targets: [
        buildAuditLogTarget("workspace", auth.getNonNullableWorkspace()),
        buildAuditLogTarget("space", space),
        buildAuditLogTarget("tool", {
          sId: mcpServerView.mcpServerId,
          name: mcpServerView.getDisplayName(),
        }),
      ],
      context: getAuditLogContext(auth),
      metadata: {
        space_name: space.name,
        space_kind: space.kind,
        tool_name: mcpServerView.getDisplayName(),
        server_type: mcpServerView.serverType,
        actor_role: auth.getNonNullableWorkspace().role,
      },
    });

    return ctx.json({ deleted: true });
  }
);

export default app;
