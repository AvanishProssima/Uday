import path from "path";
import { defineConfig } from "vitest/config";

// Minimal config for the DB-free sandbox S3 session-minting tests (mirrors
// vitest.storage.config.mjs — the default vite.config.mjs globalSetup demands
// a live test database; these tests mock the STS client boundary and touch no
// DB/network).
// Use it with:
//   npx vitest --config vitest.sandbox-s3.config.mjs --run
export default defineConfig({
  test: {
    globals: true,
    environment: "node",
    include: ["lib/api/sandbox/s3/token.test.ts"],
    passWithNoTests: false,
  },
  resolve: {
    alias: {
      "@app": path.resolve(__dirname, "./"),
    },
  },
});
