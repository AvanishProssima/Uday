import { COMMIT_HASH } from "@app/lib/commit-hash";
import { isInShutdown } from "@app/lib/shutdown_signal";
import { createHono } from "@front-api/lib/hono";

/**
 * Readiness probe endpoint.
 *
 * This endpoint is checked continuously by Kubernetes to determine if the pod should receive
 * traffic. It's kept simple and doesn't check dependencies to avoid marking all pods unready if
 * Redis/DB have transient issues.
 *
 * During pod shutdown, this probe fails immediately to signal the load balancer to stop
 * sending new connections and begin connection draining.
 *
 * The startup probe (/api/healthz/startup) handles dependency checking at pod startup.
 */
const app = createHono();

/** @ignoreswagger */
app.get("/", (ctx) => {
  const startMs = performance.now();

  if (isInShutdown()) {
    const _durationMs = performance.now() - startMs;

    return ctx.json({ status: "shutting_down" }, 503);
  }

  const response = ctx.json({ status: "ready", commitHash: COMMIT_HASH }, 200);

  const _durationMs = performance.now() - startMs;

  return response;
});

export default app;
