import fs from "fs";
import path from "path";
import { fileURLToPath } from "url";
import { describe, expect, it } from "vitest";

// #71 tripwire: every makeScript consumer must pair its execute handling
// with the right harness mode —
//   - worker READS execute (self-managed dry-run)  ⟹ default mode
//   - worker NEVER reads execute                    ⟹ { skipWithoutExecute: true }
// The second class is the historical bug: the harness invoked such workers
// flagless, they mutated production state, and the "Script was not
// executed" warning printed after the damage.
//
// Detection is deliberately code-pattern-based (args.execute access or an
// execute-destructuring parameter). A comment-only mention of execute does
// not count — which is the point: a script that only MENTIONS the flag in
// prose while its worker ignores it is exactly the bug class.

const SCRIPTS_DIR = path.dirname(fileURLToPath(import.meta.url));

function readsExecute(content: string): boolean {
  return (
    /args\.execute/.test(content) ||
    /\(\s*\{[^}]*\bexecute\b[^}]*\}\s*,/.test(content)
  );
}

function listMakeScriptFiles(): string[] {
  return fs
    .readdirSync(SCRIPTS_DIR)
    .filter((name) => name.endsWith(".ts") && !name.endsWith(".test.ts"))
    .filter((name) => name !== "helpers.ts")
    .map((name) => path.join(SCRIPTS_DIR, name))
    .filter((file) => {
      const content = fs.readFileSync(file, "utf-8");
      return /\bmakeScript\s*\(/.test(content);
    })
    .sort();
}

describe("makeScript execute pairing audit (#71)", () => {
  it("every script pairs execute handling with the right harness mode", () => {
    const offenders: { file: string; problem: string }[] = [];

    for (const file of listMakeScriptFiles()) {
      const content = fs.readFileSync(file, "utf-8");
      const name = path.basename(file);
      const usesSkip = /skipWithoutExecute/.test(content);

      if (readsExecute(content) && usesSkip) {
        offenders.push({
          file: name,
          problem:
            "worker reads execute (self-managed dry-run) but the script passes skipWithoutExecute — its dry-run branch is unreachable",
        });
      }
      if (!readsExecute(content) && !usesSkip) {
        offenders.push({
          file: name,
          problem:
            "worker never reads execute but runs flagless by default — a flagless invocation mutates state while the harness claims it did not (#71 bug class); pass { skipWithoutExecute: true }",
        });
      }
    }

    expect(
      offenders,
      `scripts with mismatched execute handling:\n${offenders
        .map((o) => `  ${o.file}: ${o.problem}`)
        .join("\n")}`
    ).toEqual([]);
  });
});
