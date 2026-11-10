import config from "@app/lib/api/config";
import { normalizeError } from "@app/types/shared/utils/error_utils";

// NOTE: the @langfuse/core and @opentelemetry/* imports below are deliberately
// dynamic (inside the function) rather than top-level. These packages are
// ESM-first and form a large cyclic dependency graph. When the front-api
// esbuild bundle pulls them in at the top level, the ESM→CJS interop triggers
// a synchronous require() storm (~25k+ re-evaluations of @opentelemetry/api)
// that pins a CPU core and prevents the server from ever reaching its first
// log line. Deferring the load to when Langfuse is actually enabled keeps the
// common (Langfuse-disabled) boot path fast. The type-only imports are erased
// at compile time and are safe to keep static.
import type { Resource } from "@opentelemetry/resources";
import type { NodeSDK } from "@opentelemetry/sdk-node";

let sdk: NodeSDK | undefined;
export let resource: Resource | undefined;

/**
 * Initialize OpenTelemetry with Langfuse instrumentation for agent-loop observability.
 * This sets up manual tracing for LLM and agent operations only.
 *
 * The heavy OTel/Langfuse modules are loaded lazily here (only when Langfuse is
 * enabled) to avoid a bundling-induced require() storm at boot — see the note
 * above the imports.
 */
export async function initializeOpenTelemetryInstrumentation({
  serviceName,
}: {
  serviceName:
    | "uday-agent-loop"
    | "uday-front"
    | "uday-reinforcement"
    | "uday-project-todo";
}): Promise<void> {
  if (!config.isLangfuseEnabled() || sdk) {
    return;
  }

  try {
    const { configureGlobalLogger, LogLevel } = await import("@langfuse/core");
    const { FilteredLangfuseSpanProcessor } = await import(
      "@app/lib/api/instrumentation/processor"
    );
    const { resourceFromAttributes } = await import("@opentelemetry/resources");
    const { NodeSDK } = await import("@opentelemetry/sdk-node");
    const { ATTR_SERVICE_NAME } = await import(
      "@opentelemetry/semantic-conventions"
    );

    // Suppress noisy "[Langfuse SDK] [WARN] No active OTEL span in context" warnings.
    configureGlobalLogger({ level: LogLevel.ERROR });

    resource = resourceFromAttributes({
      [ATTR_SERVICE_NAME]: serviceName,
    });

    sdk = new NodeSDK({
      autoDetectResources: false,
      // Disable auto-instrumentation to avoid capturing all API calls.
      instrumentations: [],
      resource,
      spanProcessors: [new FilteredLangfuseSpanProcessor()],
    });

    sdk.start();
  } catch (error) {
    // Use console.warn as this code is called in a specific context in Next.js.
    console.warn(
      {
        error: normalizeError(error),
      },
      "Failed to initialize Langfuse instrumentation:"
    );
  }
}
