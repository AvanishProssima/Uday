// Imported first: logs a "sign of life" before instrumentation and the app
// module graph load, so startup probe failures leave a trace in the logs.
import "./lib/startup-log";
import "./lib/tracer-config";
import "./lib/instrumentation-config";

// Eager env probe: the env layer is lazy (throws on first access, not at boot),
// so a missing/placeholder required var would otherwise pass startup and fail
// mid-request. Runs after the sign-of-life log so a hang here still leaves a
// trace. Fatal in prod on critical failures; warn-only in dev.
import { runAndReportEnvChecks } from "@app/lib/api/env_check";

runAndReportEnvChecks();

import { Server } from "node:http";
import { performance } from "node:perf_hooks";
import { markShuttingDown } from "@app/lib/shutdown_signal";
import logger from "@app/logger/logger";
import { isDevelopment } from "@app/types/shared/env";
import { setupGlobalErrorHandler } from "@app/types/shared/utils/global_error_handler";
import { serve } from "@hono/node-server";
import { honoApp } from "./app";

const KEEP_ALIVE_TIMEOUT_MS = 5000;

setupGlobalErrorHandler(logger);

const dev = isDevelopment();
const port = parseInt(process.env.PORT ?? "3000", 10);
const hostname = process.env.HOSTNAME ?? "localhost";

// The app module graph is fully imported by this point; log before binding the
// socket so a hang between here and "listening" isolates the bind step.
logger.info({ port, hostname, dev }, "front-api starting HTTP server");

const server = serve({ fetch: honoApp.fetch, port, hostname }, () => {
  // performance.nodeTiming is measured from process start, so we can split
  // total boot into Node's own bootstrap vs our app code (bundle parse +
  // module-level init + serve()).
  const totalMs = performance.now();
  const nodeBootstrapMs = performance.nodeTiming.bootstrapComplete;
  logger.info(
    {
      port,
      hostname,
      dev,
      bootMs: {
        nodeBootstrap: Math.round(nodeBootstrapMs),
        appBoot: Math.round(totalMs - nodeBootstrapMs),
        total: Math.round(totalMs),
      },
    },
    "front-api server listening"
  );
});

// `serve()` returns Server | Http2Server | Http2SecureServer; we pass no
// http2/https options so the runtime type is the plain http.Server.
if (server instanceof Server) {
  server.keepAliveTimeout = KEEP_ALIVE_TIMEOUT_MS;
}

server.on("error", (err) => {
  logger.error({ err }, "Server error");
  process.exit(1);
});

// ECS drain contract (D2, alb.tf HEALTH-CHECK CONTRACT): on task stop, ECS
// deregisters the target and sends SIGTERM; flipping /api/healthz/ready to
// 503 here makes the ALB stop sending new connections at drain start, and
// in-flight SSE drains inside the target group's 300s deregistration delay
// (container stop_timeout stays <= it). The K8s preStop HTTP hook this
// replaces had no ECS analog until this wiring.
process.on("SIGTERM", () => {
  logger.info("SIGTERM received - marking shutting down (drain)");
  markShuttingDown();
});
