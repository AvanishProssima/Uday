import path from "path";
import { defineConfig } from "vitest/config";

// Minimal config for the DB-free storage tests ONLY.
//
// The default vite.config.mjs runs vite.globalSetup.ts, which (a) demands
// FRONT_DATABASE_URI containing "test", (b) demands NODE_ENV=test, and (c)
// executes `npx tsx admin/db.ts` to run Sequelize migrations against a live
// test database. None of that is relevant here — the S3 contract test
// exercises the GCS/S3 StorageBackend implementations against a real bucket
// (no Sequelize, no Redis, no DOM), and the relocation gate test constructs
// the transfer service against env vars only (D0, issue #53).
//
// This config omits globalSetup + setupFiles so both run without a local
// postgres. Keep the `@app` alias so `@app/lib/...` resolves. Use it with:
//   npx vitest --config vitest.storage.config.mjs --run
export default defineConfig({
  test: {
    globals: true,
    environment: "node",
    include: [
      "lib/api/actions/servers/files/tools/content_sniff.test.ts",
      "lib/file_storage/backend.test.ts",
      "lib/file_storage/s3_list_content_type.test.ts",
      "temporal/relocation/lib/file_storage/transfer.test.ts",
    ],
    passWithNoTests: false,
  },
  resolve: {
    alias: {
      "@app": path.resolve(__dirname, "./"),
    },
  },
});
