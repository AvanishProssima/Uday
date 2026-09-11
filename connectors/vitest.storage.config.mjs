import path from "path";
import { defineConfig } from "vitest/config";

// Minimal config for the DB-FREE tests (mirrors front's
// vitest.storage.config.mjs pattern).
//
// The default vite.config.mjs runs vite.globalSetup.ts, which demands a live
// test database; none of the D0 storage-path tests touch Sequelize, Redis,
// or any DB — they run the real call-site code against an in-memory S3 fake.
// This config omits globalSetup + setupFiles so the suite runs without a
// local postgres. Keep the `@connectors` alias so `@connectors/...` resolves.
// Use it with:
//   npx vitest --config vitest.storage.config.mjs --run
export default defineConfig({
  resolve: {
    alias: {
      "@connectors": path.resolve(__dirname, "./src"),
    },
  },
  test: {
    environment: "node",
    include: [
      "src/lib/file_storage.test.ts",
      "src/lib/readiness.test.ts",
      "src/lib/shutdown_signal.test.ts",
      "src/lib/webhook_router_config.test.ts",
      "src/connectors/notion/lib/accessibility_check_files.test.ts",
      "src/connectors/microsoft/lib/delta_storage.test.ts",
      "src/connectors/github/lib/code/gcs_repository.test.ts",
    ],
    passWithNoTests: false,
  },
});
