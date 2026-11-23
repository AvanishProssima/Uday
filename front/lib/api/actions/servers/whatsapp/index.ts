import { makeInternalMCPServer } from "@app/lib/actions/mcp_internal_actions/utils";
import { registerTool } from "@app/lib/actions/mcp_internal_actions/wrappers";
import type { ToolContext } from "@app/lib/actions/types";
import { WHATSAPP_SERVER_NAME } from "@app/lib/api/actions/servers/whatsapp/metadata";
import { createWhatsAppTools } from "@app/lib/api/actions/servers/whatsapp/tools";
import type { Authenticator } from "@app/lib/auth";
import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";

function createServer(
  auth: Authenticator,
  toolContext?: ToolContext
): McpServer {
  const server = makeInternalMCPServer(WHATSAPP_SERVER_NAME);

  const tools = createWhatsAppTools(auth, toolContext);
  for (const tool of tools) {
    registerTool(auth, toolContext, server, tool, {
      monitoringName: WHATSAPP_SERVER_NAME,
    });
  }

  return server;
}

export default createServer;
