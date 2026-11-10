import config from "@app/lib/api/config";
import { registerUdayMcpTools } from "@app/lib/api/mcp_server/tools";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import type { Icon } from "@modelcontextprotocol/sdk/types.js";

const UDAY_LOGO_SQUARE_SVG_PATH =
  "/static/landing/logos/uday/Uday_LogoSquare.svg";
const UDAY_LOGO_SQUARE_PNG_PATH =
  "/static/landing/logos/uday/Uday_LogoSquare.png";

function getUdayMcpServerIcons(): Icon[] {
  const appUrl = config.getAppUrl();
  return [
    {
      src: `${appUrl}${UDAY_LOGO_SQUARE_SVG_PATH}`,
      mimeType: "image/svg+xml",
      sizes: ["any"],
    },
    {
      src: `${appUrl}${UDAY_LOGO_SQUARE_PNG_PATH}`,
      mimeType: "image/png",
      sizes: ["48x48"],
    },
  ];
}

const UDAY_MCP_SERVER_INSTRUCTIONS = `Uday MCP server — programmatic access to a Uday workspace for external clients (Cursor, Claude Desktop, etc.).

Every call is scoped to the authenticated Uday user and workspace.

## Key concepts

- **Workspace**: the Uday organization you signed into. All tools operate within it.
- **Conversation**: a chat thread with Uday agents. Conversations can live at workspace level or inside a Pod. Each has its own file system for attachments and generated files.
- **Pod**: a Uday project space — shared context with a description, tasks, linked company-data nodes, conversations, and files.
- **Skill**: a reusable set of instructions that Uday agents can enable when relevant.
- **File system**: scoped paths such as \`conversation-<id>/...\` or \`pod-<id>/...\`.
- **Search**: semantic search across all globally accessible Spaces in the workspace.`;

export function createUdayMcpServer(): McpServer {
  const server = new McpServer(
    {
      name: "Uday",
      version: "1.0",
      description:
        "Uday is where people and agents collaborate as co-contributors, so that work doesn't just get done – it gets rewired.",
      websiteUrl: config.getStaticWebsiteUrl(),
      icons: getUdayMcpServerIcons(),
    },
    { instructions: UDAY_MCP_SERVER_INSTRUCTIONS }
  );

  registerUdayMcpTools(server);

  return server;
}
