import path from "path";
import { defineConfig } from "vitest/config";

// Minimal config for the design-token contrast test ONLY (same rationale as
// vitest.cors.config.mjs): the default vite.config.mjs globalSetup demands a
// live test database that a pure file-parsing test must not need.
//
// Use it with:
//   npx vitest --config vitest.design-tokens.config.mjs --run lib/design_tokens/tokens_contrast.test.ts
export default defineConfig({
  test: {
    globals: true,
    environment: "node",
    include: ["lib/design_tokens/*.test.ts"],
    passWithNoTests: false,
  },
  resolve: {
    alias: {
      "@app": path.resolve(__dirname, "./"),
    },
  },
});
