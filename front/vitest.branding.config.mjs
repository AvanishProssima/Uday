import path from "path";
import { defineConfig } from "vitest/config";

// Minimal config for the branding guard test ONLY (same rationale as
// vitest.cors.config.mjs): the default vite.config.mjs globalSetup demands a
// live test database that a pure string-scanning test must not need.
//
// Use it with:
//   npx vitest --config vitest.branding.config.mjs --run lib/api/assistant/branding_guard.test.ts
export default defineConfig({
  test: {
    globals: true,
    environment: "node",
    include: ["lib/api/assistant/branding_guard.test.ts"],
    passWithNoTests: false,
  },
  resolve: {
    alias: {
      "@app": path.resolve(__dirname, "./"),
    },
  },
});
