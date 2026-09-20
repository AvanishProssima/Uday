import path from "path";
import { defineConfig } from "vitest/config";

// Minimal config for the pure CORS allowlist test ONLY (same rationale as
// vitest.urlparser.config.mjs): the default vite.config.mjs globalSetup
// demands a live test database that a pure function test must not need.
//
// Use it with:
//   npx vitest --config vitest.cors.config.mjs --run config/cors.test.ts
export default defineConfig({
  test: {
    globals: true,
    environment: "node",
    include: ["config/cors.test.ts"],
    passWithNoTests: false,
  },
  resolve: {
    alias: {
      "@app": path.resolve(__dirname, "./"),
    },
  },
});
