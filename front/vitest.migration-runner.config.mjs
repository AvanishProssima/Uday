import path from "path";
import { defineConfig } from "vitest/config";

// Minimal config for the migration-runner redaction tests ONLY (same
// rationale as vitest.storage.config.mjs): the default vite.config.mjs
// globalSetup demands a live test database that a pure child-process test
// must not need.
//
// Use it with:
//   npx vitest --config vitest.migration-runner.config.mjs --run scripts/migration-runner.test.ts
export default defineConfig({
  test: {
    globals: true,
    environment: "node",
    include: ["scripts/migration-runner.test.ts"],
    passWithNoTests: false,
  },
  resolve: {
    alias: {
      "@app": path.resolve(__dirname, "./"),
    },
  },
});
