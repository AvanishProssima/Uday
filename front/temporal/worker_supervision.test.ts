import type { WorkerName } from "@app/temporal/worker_registry";
import {
  defaultWorkerSleep,
  runWorkerWithRestart,
} from "@app/temporal/worker_supervision";
import { describe, expect, it } from "vitest";

function makeHarness(behavior: Array<Promise<void> | Error>) {
  const sleepDelaysMs: number[] = [];
  let attempt = 0;
  return {
    sleepDelaysMs,
    deps: {
      runWorker: () => {
        const step = behavior[Math.min(attempt, behavior.length - 1)];
        attempt++;
        return step instanceof Error ? Promise.reject(step) : step;
      },
      sleep: (delayMs: number) => {
        sleepDelaysMs.push(delayMs);
        return Promise.resolve();
      },
    },
    attempts: () => attempt,
  };
}

describe("runWorkerWithRestart", () => {
  it("retries a failing worker with capped exponential backoff until it starts", async () => {
    const harness = makeHarness([
      new Error("boot failure 1"),
      new Error("boot failure 2"),
      Promise.resolve(),
    ]);

    await runWorkerWithRestart("agent_loop" as WorkerName, harness.deps);

    expect(harness.attempts()).toBe(3);
    // 5s -> 10s (capped at 60s on subsequent failures).
    expect(harness.sleepDelaysMs).toEqual([5_000, 10_000]);
  });

  it("caps the backoff at the maximum delay", async () => {
    const harness = makeHarness([
      new Error("f1"),
      new Error("f2"),
      new Error("f3"),
      new Error("f4"),
      new Error("f5"),
      Promise.resolve(),
    ]);

    await runWorkerWithRestart("queues" as WorkerName, harness.deps);

    expect(harness.sleepDelaysMs).toEqual([
      5_000, 10_000, 20_000, 40_000, 60_000,
    ]);
  });

  it("treats a resolved worker as a graceful shutdown with no retry", async () => {
    const harness = makeHarness([Promise.resolve()]);

    await runWorkerWithRestart("reinforcement" as WorkerName, harness.deps);

    expect(harness.attempts()).toBe(1);
    expect(harness.sleepDelaysMs).toEqual([]);
  });

  it("defaultWorkerSleep resolves (smoke)", async () => {
    await expect(defaultWorkerSleep(0)).resolves.toBeUndefined();
  });
});
