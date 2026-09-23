import path from "path";
import { defineConfig } from "vitest/config";

// Minimal config for the DB-free S3 sandbox-mount adapter tests (mirrors
// vitest.sandbox-s3.config.mjs — the default vite.config.mjs globalSetup
// demands a live test database; these tests mock the E1 STS minting boundary
// and the sandbox root-exec boundary, and touch no DB/network).
// Use it with:
//   npx vitest --config vitest.s3-sandbox-mount.config.mjs --run
export default defineConfig({
  test: {
    globals: true,
    environment: "node",
    include: [
      "lib/api/file_system/sandbox/s3_sandbox_mount_adapter.test.ts",
      "lib/api/file_system/backends/s3_file_system_backend.test.ts",
    ],
    passWithNoTests: false,
  },
  resolve: {
    alias: {
      "@app": path.resolve(__dirname, "./"),
    },
  },
});
