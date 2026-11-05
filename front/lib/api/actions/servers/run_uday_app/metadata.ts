import { ConfigurableToolInputSchemas } from "@app/lib/actions/mcp_internal_actions/input_schemas";
import type { ServerMetadata } from "@app/lib/actions/mcp_internal_actions/tool_definition";
import { INTERNAL_MIME_TYPES } from "@uday-tt/client";

/**
 * Tools metadata for run_uday_app server.
 *
 * This server is special because the actual tool is dynamically created based on
 * the Uday app configuration. The "run_uday_app" tool here is used for the
 * configuration flow where users select which Uday app to run.
 */
export const RUN_UDAY_APP_TOOLS_METADATA = [
  {
    name: "run_uday_app",
    description: "Run a Uday App with specified parameters.",
    schema: {
      udayApp:
        ConfigurableToolInputSchemas[INTERNAL_MIME_TYPES.TOOL_INPUT.UDAY_APP],
    },
    stake: "never_ask",
    displayLabels: {
      running: "Running Uday app",
      done: "Run Uday app",
    },
    toolCostCategory: "basic",
    freeUsage: false,
  },
] as const;

export const RUN_UDAY_APP_SERVER = {
  serverInfo: {
    name: "run_uday_app" as const,
    version: "1.0.0",
    description: "Run Uday Apps with specified parameters.",
    icon: "CommandLineIcon" as const,
    authorization: null,
    documentationUrl: null,
  },
  tools: RUN_UDAY_APP_TOOLS_METADATA,
} as const satisfies ServerMetadata;
