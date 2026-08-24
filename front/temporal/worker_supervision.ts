import logger from "@app/logger/logger";
import type { WorkerName } from "@app/temporal/worker_registry";

// Worker supervision (audit O6/W2-3): a worker that fails to START (or dies
// with a run error) used to be logged once and never retried, silently
// losing that capability until the next deploy. Restart with capped
// exponential backoff. A worker RESOLVING means a graceful shutdown (SIGTERM
// path) and ends its loop without error.
//
// NOTE: workers that self-exit the PROCESS on run errors (agent_loop exits
// non-zero so ECS replaces the whole task, by design) never reach the retry
// loop — the two mechanisms are deliberately disjoint: retry for transient
// worker-level failures, task replacement for fatal ones.
const WORKER_RESTART_INITIAL_DELAY_MS = 5_000;
const WORKER_RESTART_MAX_DELAY_MS = 60_000;

export interface WorkerSupervisionDeps {
  runWorker: (name: WorkerName) => Promise<void>;
  sleep: (delayMs: number) => Promise<void>;
}

export async function runWorkerWithRestart(
  name: WorkerName,
  deps: WorkerSupervisionDeps
): Promise<void> {
  let delayMs = WORKER_RESTART_INITIAL_DELAY_MS;
  for (;;) {
    try {
      await deps.runWorker(name);
      logger.info({ workerName: name }, "Worker shut down gracefully.");
      return;
    } catch (err) {
      logger.error(
        { error: err, workerName: name, retryInMs: delayMs },
        "Worker failed; restarting with backoff."
      );
      await deps.sleep(delayMs);
      delayMs = Math.min(delayMs * 2, WORKER_RESTART_MAX_DELAY_MS);
    }
  }
}

export function defaultWorkerSleep(delayMs: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, delayMs));
}
