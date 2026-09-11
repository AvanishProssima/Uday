import { getStatsDClient } from "@connectors/types/shared/statsd";
import { afterEach, describe, expect, it, vi } from "vitest";

import { raceProbe } from "./readiness";

// #134: every probe emits its duration + outcome (ok | error | timeout),
// service- and dependency-tagged, on the same metric names front-api's
// healthz probe established (healthz.ready.duration_ms /
// healthz.ready.outcome). The statsd client is mocked at the module
// boundary — raceProbe's contract includes the emission.
const statsd = vi.hoisted(() => ({
  distribution: vi.fn(),
  increment: vi.fn(),
}));

vi.mock("@connectors/types/shared/statsd", () => ({
  getStatsDClient: () => statsd,
}));

const SERVICE = "connectors";

function expectEmission(
  outcome: "ok" | "error" | "timeout",
  dependency = "database"
) {
  const expectedTags = { dependency, outcome, service: SERVICE };
  expect(statsd.distribution).toHaveBeenCalledTimes(1);
  expect(statsd.distribution).toHaveBeenCalledWith(
    "healthz.ready.duration_ms",
    expect.any(Number),
    expectedTags
  );
  const durationArg = statsd.distribution.mock.calls[0]?.[1];
  expect(durationArg).toBeGreaterThanOrEqual(0);
  expect(statsd.increment).toHaveBeenCalledTimes(1);
  expect(statsd.increment).toHaveBeenCalledWith(
    "healthz.ready.outcome",
    1,
    expectedTags
  );
}

// D3 follow-up (#136): the /ready endpoint's race semantics are load-bearing
// (the ALB target group gates traffic on the answer), so the pure seam is
// pinned directly: fast success, fast rejection, deadline win, and the
// losing-promise late-rejection guard.
describe("raceProbe", () => {
  afterEach(() => {
    vi.restoreAllMocks();
    statsd.distribution.mockClear();
    statsd.increment.mockClear();
    expect(getStatsDClient()).toBeDefined();
  });

  it("returns [] when the probe succeeds within the deadline, emitting outcome ok", async () => {
    const failed = await raceProbe(
      Promise.resolve("ok"),
      1000,
      "database",
      SERVICE
    );
    expect(failed).toEqual([]);
    expectEmission("ok");
  });

  it("reports the dependency and calls onProbeError on a fast rejection, emitting outcome error", async () => {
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
    expectEmission("error");
  });

  it("reports the dependency when the deadline wins against a hanging probe, emitting outcome timeout", async () => {
    const failed = await raceProbe(
      new Promise(() => {}),
      20,
      "database",
      SERVICE
    );
    expect(failed).toEqual(["database"]);
    expectEmission("timeout");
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
