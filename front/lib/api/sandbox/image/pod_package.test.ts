import { existsSync } from "node:fs";
import path from "node:path";
import {
  getPodPackageSrcDir,
  POD_PACKAGE_IMAGE_DIR,
} from "@app/lib/api/sandbox/image/pod_package";
import { describe, expect, test } from "vitest";

describe("pod package build paths", () => {
  test("resolves the @uday/pod source dir under the repo root", () => {
    // cli/uday-sandbox/pod itself lands in a parallel stack, so assert the
    // resolution through markers that exist in every checkout: the repo root
    // must contain front/ (where this test runs from) and cli/uday-sandbox/
    // (the parent of the pod package).
    const srcDir = getPodPackageSrcDir();
    // pod → uday-sandbox → cli → repo root.
    const repoRoot = path.dirname(path.dirname(path.dirname(srcDir)));

    expect(srcDir.endsWith("cli/uday-sandbox/pod")).toBe(true);
    expect(existsSync(path.join(repoRoot, "front", "package.json"))).toBe(true);
    expect(existsSync(path.join(repoRoot, "cli", "uday-sandbox"))).toBe(true);
  });

  test("targets the @uday scope inside the global node_modules", () => {
    expect(POD_PACKAGE_IMAGE_DIR).toBe(
      "/opt/npm-global/lib/node_modules/@uday/pod"
    );
  });
});
