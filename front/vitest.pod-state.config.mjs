import path from "path";
import { defineConfig } from "vitest/config";

// Minimal config for the DB-free pod-state S3-arm tests (E5, #25 — mirrors
// vitest.sandbox-s3.config.mjs: the default vite.config.mjs globalSetup
// demands a live test database; these tests render commands and parse
// listings, touching no DB/network).
// Use it with:
//   npx vitest --config vitest.pod-state.config.mjs --run
export default defineConfig({
  test: {
    globals: true,
    environment: "node",
    include: ["lib/api/sandbox/pod_state_s3.test.ts", "lib/api/sandbox/pod_state_s3_flow.test.ts"],
    passWithNoTests: false,
  },
  resolve: {
    alias: {
      "@app": path.resolve(__dirname, "./"),
    },
  },
});
