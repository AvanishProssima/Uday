import path from "path";
import { defineConfig } from "vitest/config";

// Minimal config for the DB-free webbrowse/websearch provider tests ONLY.
//
// The default vite.config.mjs runs vite.globalSetup.ts, which demands a live
// test database. The browse provider tests exercise pure resolution logic and
// HTTP-boundary mapping with every network/SDK dependency mocked — no
// Sequelize, no Redis. Mirrors vitest.storage.config.mjs. Use it with:
//   npx vitest --config vitest.webbrowse.config.mjs --run
export default defineConfig({
  test: {
    globals: true,
    environment: "node",
    include: ["lib/utils/webbrowse.test.ts"],
    passWithNoTests: false,
  },
  resolve: {
    alias: {
      "@app": path.resolve(__dirname, "./"),
    },
  },
});
