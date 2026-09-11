import { afterEach, describe, expect, it, vi } from "vitest";

import { makeScript } from "./helpers";

// #71: the harness contract.
//
// Default (worker-managed dry-run — the majority of scripts read `execute`
// themselves and print a preview): the warning prints BEFORE the worker,
// never after the damage.
//
// `{ skipWithoutExecute: true }` (required for workers that never read
// `execute` — see helpers_audit.test.ts): the harness NEVER invokes the
// worker without --execute.

// Sequence recorder for ordering assertions (warning before/after worker).
let sequence: string[] = [];

function setupArgv(argv: string[]) {
  const originalArgv = process.argv;
  process.argv = ["node", "script.ts", ...argv];
  return () => {
    process.argv = originalArgv;
  };
}

async function runScript(
  argv: string[],
  worker: (args: { execute?: boolean }, logger: unknown) => Promise<void>,
  options?: { skipWithoutExecute?: boolean }
): Promise<{ exitCode: number | undefined; warnings: string[] }> {
  sequence = [];
  const warnings: string[] = [];

  // Record-and-continue (NOT throw): a throwing sentinel would be swallowed
  // by makeScript's own .catch and surface as an unhandled rejection. In
  // every harness path process.exit is the terminal statement, so letting
  // the mock return is observationally equivalent.
  const exitSpy = vi
    .spyOn(process, "exit")
    .mockImplementation((code?: number | string | null | undefined) => {
      sequence.push(`exit:${code ?? 0}`);
      return undefined as never;
    });
  const warnSpy = vi
    .spyOn(console, "warn")
    .mockImplementation((...args: unknown[]) => {
      sequence.push("warn");
      warnings.push(args.map((a) => String(a)).join(" "));
    });
  const logSpy = vi.spyOn(console, "log").mockImplementation(() => {});
  const errorSpy = vi.spyOn(console, "error").mockImplementation(() => {});
  const restoreArgv = setupArgv(argv);

  makeScript({}, worker, options);

  // makeScript is fire-and-forget (yargs parseAsync + .then chain); every
  // path ends in process.exit, so that's the stable completion signal.
  await vi.waitFor(
    () => {
      expect(exitSpy).toHaveBeenCalled();
    },
    { timeout: 3000 }
  );
  // Let any worker promise resolved just-before-exit settle for assertions.
  await new Promise((resolve) => setImmediate(resolve));

  const exitCode = exitSpy.mock.calls[0]?.[0] as number | undefined;
  exitSpy.mockRestore();
  warnSpy.mockRestore();
  logSpy.mockRestore();
  errorSpy.mockRestore();
  restoreArgv();
  return { exitCode, warnings };
}

afterEach(() => {
  vi.restoreAllMocks();
});

describe("makeScript execute contract (#71)", () => {
  it("a flagless run with skipWithoutExecute NEVER invokes the worker, warns first, exits 0", async () => {
    const worker = vi.fn(async (_args: { execute?: boolean }) => {
      sequence.push("worker");
    });

    const { exitCode, warnings } = await runScript([], worker, {
      skipWithoutExecute: true,
    });

    expect(worker).not.toHaveBeenCalled();
    expect(exitCode).toBe(0);
    expect(warnings.length).toBe(1);
    expect(warnings[0]).toContain("--execute");
    expect(warnings[0]).toContain("was not executed");
    expect(sequence).toEqual(["warn", "exit:0"]);
  });

  it("a flagless DEFAULT run invokes the worker with execute=false, AFTER the warning (worker-managed dry-run)", async () => {
    const worker = vi.fn(async (_args: { execute?: boolean }) => {
      sequence.push("worker");
    });

    const { warnings } = await runScript([], worker);

    expect(worker).toHaveBeenCalledTimes(1);
    const args = worker.mock.calls[0]?.[0];
    expect(args?.execute).toBe(false);
    expect(warnings.length).toBe(1);
    expect(warnings[0]).toContain("dry-run");
    expect(warnings[0]).toContain("--execute");
    // The warning must precede the worker's own dry-run output — the
    // historical lie was the warning printing AFTER the damage.
    expect(sequence).toEqual(["warn", "worker", "exit:0"]);
  });

  it("--execute invokes the worker with execute=true and prints no warning", async () => {
    const worker = vi.fn(async (_args: { execute?: boolean }) => {
      sequence.push("worker");
    });

    const { warnings, exitCode } = await runScript(["--execute"], worker);

    expect(worker).toHaveBeenCalledTimes(1);
    expect(worker.mock.calls[0]?.[0]?.execute).toBe(true);
    expect(warnings.length).toBe(0);
    expect(sequence).toEqual(["worker", "exit:0"]);
    expect(exitCode).toBe(0);
  });
});
