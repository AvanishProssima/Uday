import type { Logger } from "@app/logger/logger";
import logger from "@app/logger/logger";
import type { Options } from "yargs";
import yargs from "yargs";
import { hideBin } from "yargs/helpers";

// Define a type for the argument specification object.
export type ArgumentSpecs = {
  [key: string]: Options & { type?: "array" | "string" | "boolean" | "number" };
};

// Define a type for the worker function.
type WorkerFunction<T> = (args: T, logger: Logger) => Promise<void>;

// Define a utility type to infer the argument types from the argument specs.
type InferArgs<T> = {
  [P in keyof T]: T[P] extends { type: "number" }
    ? number
    : T[P] extends { type: "boolean" }
      ? boolean
      : T[P] extends { type: "string" }
        ? string
        : T[P] extends { type: "array" }
          ? string[]
          : never;
} & { execute?: boolean };

const defaultArgumentSpecs: ArgumentSpecs = {
  execute: {
    alias: "e",
    describe: "Execute the script",
    type: "boolean" as const,
    default: false,
  },
};

/**
 * Execute contract (#71):
 *
 * - The "not executed" warning prints BEFORE the worker runs — never after
 *   the damage (historically the worker ran first and the warning printed
 *   last, a lie for any worker that ignored the flag).
 * - By default the worker runs even flagless (`execute: false`), because
 *   the large majority of scripts implement their own dry-run preview
 *   (they read `execute` and report what they would change). Those scripts
 *   OWN the no-mutation contract.
 * - Scripts whose worker does NOT read `execute` MUST pass
 *   `{ skipWithoutExecute: true }`: the harness then never invokes the
 *   worker without `--execute` — a flagless run cannot mutate anything.
 *   `scripts/helpers_audit.test.ts` enforces this pairing across the
 *   scripts tree.
 * - With `--execute`, the worker runs with `execute: true` and no warning.
 */
export function makeScript<T extends ArgumentSpecs>(
  argumentSpecs: T,
  worker: WorkerFunction<InferArgs<T> & { execute: boolean }>,
  options: { skipWithoutExecute?: boolean } = {}
): void {
  const argv = yargs(hideBin(process.argv));

  const combinedArgumentSpecs = { ...defaultArgumentSpecs, ...argumentSpecs };

  // Configure yargs using the provided argument specifications.
  Object.entries(combinedArgumentSpecs).forEach(([key, optionSpec]) => {
    argv.option(key, optionSpec);
  });

  argv
    .help("h")
    .alias("h", "help")
    .parseAsync()
    .then(async (args) => {
      const scriptLogger = logger.child({
        execute: args.execute,
      });

      if (!args.execute) {
        // BEFORE any work (#71) — the flag means what it says.
        console.warn(
          "\x1b[33m%s\x1b[0m", // yellow
          options.skipWithoutExecute
            ? "Script was not executed. Use --execute flag to run the script."
            : "Script dry-run (worker manages it). Pass --execute to apply changes."
        );
      }

      // Flagless, the worker only runs unless this script asked the harness
      // to enforce the skip (#71).
      if (args.execute || !options.skipWithoutExecute) {
        await worker(args as InferArgs<T & { execute: boolean }>, scriptLogger);
      }

      process.exit(0);
    })
    .catch((error) => {
      console.error("An error occurred:", error);
      process.exit(1);
    });
}
