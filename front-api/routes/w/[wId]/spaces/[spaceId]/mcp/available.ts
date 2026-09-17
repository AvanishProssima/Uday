import { getAvailabilityOfInternalMCPServerById } from "@app/lib/actions/mcp_internal_actions/constants";
import type { MCPServerType } from "@app/lib/api/mcp";
import { InternalMCPServerInMemoryResource } from "@app/lib/resources/internal_mcp_server_in_memory_resource";
import { MCPServerViewResource } from "@app/lib/resources/mcp_server_view_resource";
import { RemoteMCPServerResource } from "@app/lib/resources/remote_mcp_servers_resource";
import { workspaceApp } from "@front-api/middlewares/ctx";
import type { HandlerResult } from "@front-api/middlewares/utils";
import { withSpace } from "@front-api/middlewares/with_space";

export type GetMCPServersResponseBody = {
  success: boolean;
  servers: MCPServerType[];
};

// Mounted under /api/w/:wId/spaces/:spaceId/mcp/available.
//
// Lists MCP servers available to add to the space — i.e. servers that exist
// in the workspace and are not yet attached to this space. Company-wide
// (global-space) tools are listed too (attaching gives the space its own
// visible copy), except ambient auto internal tools which exist in every
// space by design.
const app = workspaceApp();

/** @ignoreswagger */
app.get(
  "/",
  // Read-or-administrate (not strict read): restricted spaces grant workspace
  // admins only the administrate permission, and this listing must stay
  // reachable for them like the attached-tools listing is.
  withSpace({ requireCanReadOrAdministrate: true }),
  async (ctx): HandlerResult<GetMCPServersResponseBody> => {
    const auth = ctx.get("auth");
    const space = ctx.get("space");

    const [
      internalInstalledServers,
      remoteInstalledServers,
      workspaceServerViews,
    ] = await Promise.all([
      InternalMCPServerInMemoryResource.listByWorkspace(auth),
      RemoteMCPServerResource.listByWorkspace(auth, {
        includeHeavyAttributes: [
          "authorization",
          "cachedTools",
          "customHeaders",
          "lastError",
          "sharedSecret",
        ],
      }),
      MCPServerViewResource.listByWorkspaceEnsuringAutoViews(auth),
    ]);

    // Company-wide (global) tools ARE addable to a space — attaching one is
    // how a space gets its own visible copy of a tool the workspace already
    // activated. The exception: ambient auto internal tools, which exist in
    // every space by design and would flood the picker.
    const globalHiddenServersId = workspaceServerViews
      .filter(
        (s) =>
          s.space.kind === "global" &&
          s.serverType === "internal" &&
          s.internalMCPServerId !== null &&
          getAvailabilityOfInternalMCPServerById(s.internalMCPServerId) !==
            "manual"
      )
      .map((s) => s.mcpServerId);

    const spaceServerViews = workspaceServerViews.filter(
      (s) => s.space.id === space.id
    );
    const spaceServersId = spaceServerViews.map((s) => s.mcpServerId);

    const availableServer: MCPServerType[] = [];

    for (const srv of internalInstalledServers) {
      if (
        !spaceServersId.includes(srv.id) &&
        !globalHiddenServersId.includes(srv.id)
      ) {
        availableServer.push(srv.toJSON());
      }
    }

    for (const srv of remoteInstalledServers) {
      if (
        !spaceServersId.includes(srv.sId) &&
        !globalHiddenServersId.includes(srv.sId)
      ) {
        availableServer.push(srv.toJSON());
      }
    }

    return ctx.json({
      success: true,
      servers: availableServer,
    });
  }
);

export default app;
