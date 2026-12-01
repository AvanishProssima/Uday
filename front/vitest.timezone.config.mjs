import path from "path";
import { defineConfig } from "vitest/config";

// Minimal config for the pure timezone validation test ONLY (same rationale
// as vitest.cors.config.mjs): the default vite.config.mjs globalSetup demands
// a live test database that a pure function test must not need.
//
// Use it with:
//   npx vitest --config vitest.timezone.config.mjs --run lib/utils/timezone.test.ts
export default defineConfig({
  test: {
    globals: true,
    environment: "node",
    include: ["lib/utils/timezone.test.ts"],
    passWithNoTests: false,
  },
  resolve: {
    alias: {
      "@app": path.resolve(__dirname, "./"),
    },
  },
});
