import { describe, expect, it, vi } from "vitest";

import { raceProbe } from "./readiness";

const SERVICE = "connectors";

// D3 follow-up (#136): the /ready endpoint's race semantics are load-bearing
// (the ALB target group gates traffic on the answer), so the pure seam is
// pinned directly: fast success, fast rejection, deadline win, and the
// losing-promise late-rejection guard.
describe("raceProbe", () => {
  it("returns [] when the probe succeeds within the deadline", async () => {
    const failed = await raceProbe(
      Promise.resolve("ok"),
      1000,
      "database",
      SERVICE
    );
    expect(failed).toEqual([]);
  });

  it("reports the dependency and calls onProbeError on a fast rejection", async () => {
    const onProbeError = vi.fn();
    const failed = await raceProbe(
      Promise.reject(new Error("connect ECONNREFUSED")),
      1000,
      "database",
      SERVICE,
      onProbeError
    );
    expect(failed).toEqual(["database"]);
    expect(onProbeError).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({ message: "connect ECONNREFUSED" })
    );
  });

  it("reports the dependency when the deadline wins against a hanging probe", async () => {
    const failed = await raceProbe(
      new Promise(() => {}),
      20,
      "database",
      SERVICE
    );
    expect(failed).toEqual(["database"]);
  });

  it("does not raise unhandledRejection when the losing probe rejects late", async () => {
    const onUnhandledRejection = vi.fn();
    process.on("unhandledRejection", onUnhandledRejection);

    let rejectProbe: ((error: Error) => void) | undefined;
    const probe = new Promise<unknown>((_, reject) => {
      rejectProbe = reject;
    });

    const failed = await raceProbe(probe, 20, "database", SERVICE);
    expect(failed).toEqual(["database"]);

    // Reject AFTER the race resolved: the creation-time .catch must own it.
    if (rejectProbe) {
      rejectProbe(new Error("late TCP failure"));
    }
    // Give the microtask + macrotask queues a cycle for the rejection to
    // surface if it were unhandled.
    await new Promise((resolve) => setImmediate(resolve));
    expect(onUnhandledRejection).not.toHaveBeenCalled();

    process.off("unhandledRejection", onUnhandledRejection);
  });
});
