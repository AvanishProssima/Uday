import path from "path";
import { defineConfig } from "vitest/config";

// Minimal config for the Fireworks client wire-format tests ONLY (same
// rationale as vitest.urlparser.config.mjs): the default vite.config.mjs
// globalSetup demands a live test database that pure payload-shape tests
// must not need.
//
// Use it with:
//   npx vitest --config vitest.fireworks-client.config.mjs --run
export default defineConfig({
  test: {
    globals: true,
    environment: "node",
    include: [
      "lib/model_constructors/stream/clients/fireworks.test.ts",
      "lib/model_constructors/stream/clients/zai.test.ts",
      "lib/model_constructors/providers/fireworks/models/kimi_k3.test.ts",
    ],
    passWithNoTests: false,
  },
  resolve: {
    alias: {
      "@app": path.resolve(__dirname, "./"),
    },
  },
});
