import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import type { Result, UdayAPI } from "@uday-tt/client";
import { Err, Ok } from "@uday-tt/client";

import { CLI_VERSION } from "../../utils/version.js";
import { EditFileTool } from "../tools/editFile.js";
import { ReadFileTool } from "../tools/readFile.js";
import { RunCommandTool } from "../tools/runCommand.js";
import { SearchContentTool } from "../tools/searchContent.js";
import { SearchFilesTool } from "../tools/searchFiles.js";
import { CLIMcpTransport } from "./cliTransport.js";

// Add local development tools to the MCP server
export const useFileSystemServer = async (
  udayAPI: UdayAPI,
  onServerIdReceived: (serverId: string) => void,
  diffApprovalCallback?: (
    originalContent: string,
    updatedContent: string,
    filePath: string
  ) => Promise<boolean>
): Promise<Result<void, Error>> => {
  // Check if using API key authentication - MCP servers require OAuth
  const apiKey = await udayAPI.getApiKey();
  if (apiKey?.startsWith("sk-")) {
    return new Err(
      new Error(
        "File system access requires OAuth authentication. API keys don't support MCP server registration. Please use 'uday login' to authenticate with OAuth for file system features."
      )
    );
  }

  const server = new McpServer({
    name: "fs-cli",
    version: CLI_VERSION,
  });

  const readFileTool = new ReadFileTool();
  const searchFilesTool = new SearchFilesTool();
  const searchContentTool = new SearchContentTool();
  const editFileTool = new EditFileTool();
  const runCommandTool = new RunCommandTool();

  if (diffApprovalCallback) {
    editFileTool.setDiffApprovalCallback(diffApprovalCallback);
  }

  const tools = [
    readFileTool,
    searchFilesTool,
    searchContentTool,
    editFileTool,
    runCommandTool,
  ];

  for (const tool of tools) {
    server.registerTool(
      tool.name,
      {
        description: tool.description,
        inputSchema: tool.inputSchema.shape,
      },
      tool.execute.bind(tool)
    );
  }

  const transport = new CLIMcpTransport(udayAPI, onServerIdReceived, "fs-cli");

  try {
    await server.connect(transport);
    return new Ok(undefined);
  } catch (error) {
    console.error("[MCP Connection Failed]", error);
    return new Err(
      new Error(
        `Failed to connect MCP server: ${
          error instanceof Error ? error.message : String(error)
        }`
      )
    );
  }
};
