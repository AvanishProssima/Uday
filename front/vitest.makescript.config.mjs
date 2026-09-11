import path from "path";
import { defineConfig } from "vitest/config";

// Minimal config for the DB-free makeScript harness tests (mirrors
// vitest.text_extraction.config.mjs — the default vite.config.mjs
// globalSetup demands a live test database; these tests stub the process
// boundary and touch no DB/network).
// Use it with:
//   npx vitest --config vitest.makescript.config.mjs --run
export default defineConfig({
  resolve: {
    alias: {
      "@app": path.resolve(__dirname, "./"),
    },
  },
  test: {
    globals: true,
    environment: "node",
    include: ["scripts/helpers.test.ts", "scripts/helpers_audit.test.ts"],
    passWithNoTests: false,
  },
});
