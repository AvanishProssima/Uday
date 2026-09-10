import path from "path";
import { defineConfig } from "vitest/config";

// Minimal config for the DB-FREE Tika text-extraction client tests
// (mirrors vitest.storage.config.mjs — the default vite.config.mjs
// globalSetup demands a live test database; these tests stub global fetch
// and touch no DB/Redis/Sequelize).
// Use it with:
//   npx vitest --config vitest.text-extraction.config.mjs --run
export default defineConfig({
  resolve: {
    alias: {
      "@connectors": path.resolve(__dirname, "./src"),
    },
  },
  test: {
    environment: "node",
    include: ["src/types/shared/text_extraction/index.test.ts"],
    passWithNoTests: false,
  },
});
