/**
 * Race a dependency probe against a deadline (the D3 #15 `/ready`
 * endpoints). Resolves with the failed-dependency list — `[]` means ready.
 *
 * The `.catch` is attached to the raced promise AT CREATION: if the
 * deadline wins and the probe rejects later (TCP-level failures can
 * outlive any reasonable deadline), the rejection already has a handler —
 * no unhandledRejection. The deadline timer is cleared in `finally` so no
 * probe leaves a live timer on the event loop.
 */
export async function raceProbe(
  probe: Promise<unknown>,
  timeoutMs: number,
  failureName: string,
  _service: string,
  onProbeError?: (error: unknown) => void
): Promise<string[]> {
  const failed: string[] = [];
  let timeoutHandle: ReturnType<typeof setTimeout> | undefined;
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
          failed.push(failureName);
          resolve();
        }, timeoutMs);
      }),
    ]);
  } finally {
    if (timeoutHandle) {
      clearTimeout(timeoutHandle);
    }
  }
  return failed;
}
