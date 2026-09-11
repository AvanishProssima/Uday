import { getStatsDClient } from "@connectors/types/shared/statsd";

/**
 * Race a dependency probe against a deadline (the D3 #15 `/ready`
 * endpoints). Resolves with the failed-dependency list — `[]` means ready.
 *
 * The `.catch` is attached to the raced promise AT CREATION: if the
 * deadline wins and the probe rejects later (TCP-level failures can
 * outlive any reasonable deadline), the rejection already has a handler —
 * no unhandledRejection. The deadline timer is cleared in `finally` so no
 * probe leaves a live timer on the event loop.
 *
 * #134: every probe emits its duration + outcome (ok | error | timeout),
 * service- and dependency-tagged. The duration metric name is the one
 * front-api's healthz probe established; the outcome counter is new.
 * Emission is best-effort — a broken metrics client must never fail the
 * probe itself.
 */
export async function raceProbe(
  probe: Promise<unknown>,
  timeoutMs: number,
  failureName: string,
  service: string,
  onProbeError?: (error: unknown) => void
): Promise<string[]> {
  const failed: string[] = [];
  let timedOut = false;
  let timeoutHandle: ReturnType<typeof setTimeout> | undefined;
  const startMs = performance.now();
  try {
    await Promise.race([
      probe.catch((error: unknown) => {
        if (onProbeError) {
          onProbeError(error);
        }
        failed.push(failureName);
      }),
      new Promise<void>((resolve) => {
        timeoutHandle = setTimeout(() => {
          timedOut = true;
          failed.push(failureName);
          resolve();
        }, timeoutMs);
      }),
    ]);
  } finally {
    if (timeoutHandle) {
      clearTimeout(timeoutHandle);
    }
    const outcome = failed.length === 0 ? "ok" : timedOut ? "timeout" : "error";
    const tags = { dependency: failureName, outcome, service };
    try {
      getStatsDClient().distribution(
        "healthz.ready.duration_ms",
        performance.now() - startMs,
        tags
      );
      getStatsDClient().increment("healthz.ready.outcome", 1, tags);
    } catch {
      // Best-effort metrics: never fail the probe over emission.
    }
  }
  return failed;
}
