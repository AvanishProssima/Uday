import path from "path";
import { defineConfig } from "vitest/config";

// Minimal config for the storage-backend conformance test ONLY.
//
// The default vite.config.mjs runs vite.globalSetup.ts, which (a) demands
// FRONT_DATABASE_URI containing "test", (b) demands NODE_ENV=test, and (c)
// executes `npx tsx admin/db.ts` to run Sequelize migrations against a live
// test database. None of that is relevant to the storage contract test — it
// exercises the GCS/S3 StorageBackend implementations against a real bucket
// and imports no Sequelize, no Redis, no DOM.
//
// This config omits globalSetup + setupFiles so the S3 round-trip can run
// without a local postgres. Keep the `@app` alias so `@app/lib/...` resolves.
// Use it with:
//   npx vitest --config vitest.storage.config.mjs --run lib/file_storage/backend.test.ts
export default defineConfig({
  test: {
    globals: true,
    environment: "node",
    include: ["lib/file_storage/backend.test.ts"],
    passWithNoTests: false,
  },
  resolve: {
    alias: {
      "@app": path.resolve(__dirname, "./"),
    },
  },
});
