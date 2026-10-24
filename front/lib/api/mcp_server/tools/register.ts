import { getAuthenticatorFromMcpContext } from "@app/lib/api/mcp_server/context";
import type { WorkOSWorkspaceAuthenticator } from "@app/lib/api/workos_authenticator";
import type {
  McpServer,
  ToolCallback,
} from "@modelcontextprotocol/sdk/server/mcp.js";
import type { CallToolResult } from "@modelcontextprotocol/sdk/types.js";
import type { z } from "zod";

type UdayMcpInputSchema = Record<string, z.ZodTypeAny>;

type InferMcpToolArgs<T extends UdayMcpInputSchema> = {
  [K in keyof T]: z.infer<T[K]>;
};

type UdayMcpToolConfig<T extends UdayMcpInputSchema | undefined = undefined> = {
  title?: string;
  description?: string;
  inputSchema?: T;
  _meta?: Record<string, unknown>;
};

type UdayMcpToolHandlerResult = CallToolResult | Promise<CallToolResult>;

type UdayMcpToolHandler<T extends UdayMcpInputSchema | undefined> =
  T extends UdayMcpInputSchema
    ? (
        auth: WorkOSWorkspaceAuthenticator,
        args: InferMcpToolArgs<T>
      ) => UdayMcpToolHandlerResult
    : (auth: WorkOSWorkspaceAuthenticator) => UdayMcpToolHandlerResult;

export function registerUdayMcpTool<
  T extends UdayMcpInputSchema | undefined = undefined,
>(
  server: McpServer,
  name: string,
  config: UdayMcpToolConfig<T>,
  handler: UdayMcpToolHandler<T>
): void {
  if (config.inputSchema === undefined) {
    server.registerTool(
      name,
      {
        title: config.title,
        description: config.description,
        _meta: config._meta,
      },
      ((extra) => {
        const auth = getAuthenticatorFromMcpContext(extra);
        return (handler as UdayMcpToolHandler<undefined>)(auth);
      }) as ToolCallback<undefined>
    );
    return;
  }

  server.registerTool(name, config, ((args, extra) => {
    const auth = getAuthenticatorFromMcpContext(extra);
    return (handler as UdayMcpToolHandler<UdayMcpInputSchema>)(auth, args);
  }) as ToolCallback<UdayMcpInputSchema>);
}
