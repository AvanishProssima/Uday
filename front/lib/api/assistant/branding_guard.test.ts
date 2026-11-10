import {
  extractTemplateLiteralContents,
  findBrandingViolations,
  findDustNameTokens,
  findDustPromptTags,
  MODEL_VISIBLE_DUST_ALLOWLIST,
} from "@app/lib/api/assistant/branding_guard";
import { HELPER_PROMPT_TEMPLATE } from "@app/lib/api/assistant/global_agents/configurations/helper_prompt";
import { getGlobalAgentMetadata } from "@app/lib/api/assistant/global_agents/global_agent_metadata";
import { GLOBAL_AGENTS_SID } from "@app/types/assistant/assistant";
import fs from "fs";
import path from "path";
import { describe, expect, it } from "vitest";

// import.meta.dirname (typed by @types/node) is shimmed by vitest to the
// real filesystem path in every test environment (node and jsdom); the URL
// fallback covers exotic runtimes where pathless URLs would break pathname
// derivation.
const TEST_DIR: string =
  typeof import.meta.dirname === "string"
    ? import.meta.dirname
    : path.dirname(decodeURIComponent(new URL(import.meta.url).pathname));
const FRONT_ROOT = path.resolve(TEST_DIR, "..", "..", "..");
const SOURCE_SCAN_ROOTS = [
  path.join(FRONT_ROOT, "lib"),
  path.join(FRONT_ROOT, "types", "assistant"),
];
const GLOBAL_AGENTS_TREE = path.join(
  FRONT_ROOT,
  "lib",
  "api",
  "assistant",
  "global_agents"
);

function collectTsFiles(root: string): string[] {
  const files: string[] = [];
  const walk = (dir: string) => {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      if (entry.name === "node_modules" || entry.name === "dist") {
        continue;
      }
      const filePath = path.join(dir, entry.name);
      if (entry.isDirectory()) {
        walk(filePath);
      } else if (
        entry.name.endsWith(".ts") &&
        !entry.name.endsWith(".test.ts")
      ) {
        files.push(filePath);
      }
    }
  };
  walk(root);
  return files.sort();
}

describe("branding guard — model-visible layer (spec #405)", () => {
  it("global agent catalog: names and descriptions carry no upstream-brand identifiers", () => {
    const offenders: string[] = [];
    for (const sId of Object.values(GLOBAL_AGENTS_SID)) {
      const metadata = getGlobalAgentMetadata(sId);
      for (const field of ["name", "description"] as const) {
        const violations = findBrandingViolations(metadata[field]);
        if (violations.length > 0) {
          offenders.push(
            `${metadata.sId}.${field}=${JSON.stringify(metadata[field])} -> ${violations
              .map((violation) => violation.snippet)
              .join(", ")}`
          );
        }
      }
    }
    expect(
      offenders,
      "upstream-brand identifiers in the global agent catalog (these names and descriptions reach model context via the agent list)"
    ).toEqual([]);
  });

  it("agent definition tree: no upstream-brand name tokens in source (names, prose, tool descriptions)", () => {
    const offenders: string[] = [];
    for (const file of collectTsFiles(GLOBAL_AGENTS_TREE)) {
      const tokens = findDustNameTokens(fs.readFileSync(file, "utf8"));
      if (tokens.length > 0) {
        offenders.push(
          `${path.relative(FRONT_ROOT, file)}: ${tokens.join(", ")}`
        );
      }
    }
    expect(
      offenders,
      "upstream-brand name tokens in the agent definition tree (mention handles, catalog names, tool-description prose)"
    ).toEqual([]);
  }, 60_000);

  it("prompt XML tags across the server library are allowlisted only", () => {
    const offenders: string[] = [];
    for (const root of SOURCE_SCAN_ROOTS) {
      for (const file of collectTsFiles(root)) {
        const tags = findDustPromptTags(fs.readFileSync(file, "utf8"));
        if (tags.length > 0) {
          offenders.push(
            `${path.relative(FRONT_ROOT, file)}: ${tags.join(", ")}`
          );
        }
      }
    }
    expect(
      offenders,
      "non-allowlisted upstream-brand prompt tags (tag names reach model context verbatim)"
    ).toEqual([]);
  }, 60_000);

  it("prompt catalog template literals carry no upstream-brand identifiers", () => {
    // Scans the prompt strings themselves (template-literal contents) in the
    // agent prompt catalogs — the layer the kebab-token tree scan cannot
    // see: bare words like a "Dust" sentence inside deep-dive or memory
    // instructions. Imports, comments and asset URLs are not template
    // literals and stay out of the surface; interpolated ${...} values are
    // separate constants covered by the other legs.
    const promptCatalogFiles = [
      "lib/api/assistant/global_agents/configurations/helper_prompt.ts",
      "lib/api/assistant/global_agents/configurations/uday/uday.ts",
      "lib/api/assistant/global_agents/configurations/uday/deep-dive.ts",
    ];
    const offenders: string[] = [];
    for (const relativePath of promptCatalogFiles) {
      const source = fs.readFileSync(
        path.join(FRONT_ROOT, relativePath),
        "utf8"
      );
      for (const literal of extractTemplateLiteralContents(source)) {
        const violations = findBrandingViolations(literal);
        if (violations.length > 0) {
          offenders.push(
            `${relativePath}: ${violations
              .map(
                (violation) => `${violation.snippet} in …${violation.context}…`
              )
              .join(" | ")}`
          );
        }
      }
    }
    expect(
      offenders,
      "upstream-brand identifiers inside agent prompt strings (instructions reach model context verbatim)"
    ).toEqual([]);
  });

  it("help agent prompt: clean outside its one sanctioned non-affiliation rule", () => {
    expect(findBrandingViolations(HELPER_PROMPT_TEMPLATE)).toEqual([]);
  });

  it("sanctioned non-affiliation rule stays in sync between prompt and allowlist", () => {
    const sanctioned = MODEL_VISIBLE_DUST_ALLOWLIST.find(
      (entry) => entry.id === "sanctioned-helper-non-affiliation-rule"
    );
    expect(sanctioned).toBeDefined();
    // Drift check: the allowlist entry must remain a verbatim substring of
    // the prompt, or the two have diverged and the tripwire lost its anchor.
    expect(HELPER_PROMPT_TEMPLATE).toContain(sanctioned?.match);
  });

  it("guard unit: branded text is flagged, clean text is not", () => {
    expect(findBrandingViolations("Welcome to Uday by Prossima.")).toEqual([]);
    expect(
      findBrandingViolations("Legacy mention handle @dust must not appear.")
    ).not.toEqual([]);
    expect(findDustPromptTags("<dust_system>ok</dust_system>")).toEqual([]);
    expect(findDustPromptTags("<dust_custom>")).toEqual(["<dust_custom>"]);
  });
});
