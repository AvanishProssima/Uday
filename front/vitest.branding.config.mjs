import path from "path";
import { defineConfig } from "vitest/config";

// Minimal config for the DB-free branding tests ONLY (same rationale as
// vitest.cors.config.mjs): the default vite.config.mjs globalSetup demands a
// live test database that pure string/byte-scanning tests must not need.
//
// Use it with:
//   npx vitest --config vitest.branding.config.mjs --run
// (model-visible strings: branding_guard; shipped artwork: icon_guard)
export default defineConfig({
  test: {
    globals: true,
    environment: "node",
    include: [
      "lib/api/assistant/branding_guard.test.ts",
      "lib/static_assets/icon_guard.test.ts",
    ],
    passWithNoTests: false,
  },
  resolve: {
    alias: {
      "@app": path.resolve(__dirname, "./"),
    },
  },
});
