import path from "path";
import { defineConfig } from "vitest/config";

// Minimal config for the pure avatar-URL parser test ONLY (same rationale as
// vitest.storage.config.mjs): the default vite.config.mjs globalSetup demands
// a live test database that a pure function test must not need.
//
// Use it with:
//   npx vitest --config vitest.urlparser.config.mjs --run lib/api/assistant/configuration/public_asset_urls.test.ts
export default defineConfig({
  test: {
    globals: true,
    environment: "node",
    include: ["lib/api/assistant/configuration/public_asset_urls.test.ts"],
    passWithNoTests: false,
  },
  resolve: {
    alias: {
      "@app": path.resolve(__dirname, "./"),
    },
  },
});
