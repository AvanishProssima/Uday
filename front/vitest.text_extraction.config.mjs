import path from "path";
import { defineConfig } from "vitest/config";

// Minimal config for the DB-free text-extraction client tests ONLY.
//
// The default vite.config.mjs runs vite.globalSetup.ts, which (a) demands
// FRONT_DATABASE_URI containing "test", (b) demands NODE_ENV=test, and (c)
// executes `npx tsx admin/db.ts` to run Sequelize migrations against a live
// test database. None of that is relevant here — the TextExtraction client
// tests stub the global fetch with canned Tika response shapes (no Sequelize,
// no Redis, no network). Same pattern as vitest.storage.config.mjs. Use it
// with:
//   npx vitest --config vitest.text_extraction.config.mjs --run
export default defineConfig({
  test: {
    globals: true,
    environment: "node",
    include: ["types/shared/text_extraction/index.test.ts", "types/shared/text_extraction/image_ocr.test.ts"],
    passWithNoTests: false,
  },
  resolve: {
    alias: {
      "@app": path.resolve(__dirname, "./"),
    },
  },
});
