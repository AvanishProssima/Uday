import path from "path";
import { defineConfig } from "vitest/config";

// Minimal config for the pure workspace-count tier test ONLY (same rationale
// as vitest.urlparser.config.mjs): the default vite.config.mjs globalSetup
// demands a live test database that a pure function test must not need.
//
// Use it with:
//   npx vitest --config vitest.workspace-limits.config.mjs --run lib/plans/workspace_limits.test.ts
export default defineConfig({
  test: {
    globals: true,
    environment: "node",
    include: ["lib/plans/workspace_limits.test.ts"],
    passWithNoTests: false,
  },
  resolve: {
    alias: {
      "@app": path.resolve(__dirname, "./"),
    },
  },
});
