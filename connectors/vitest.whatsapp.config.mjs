import path from "path";
import { defineConfig } from "vitest/config";

// Minimal config for the DB-FREE WhatsApp webhook tests
// (mirrors vitest.storage.config.mjs — the default vite.config.mjs
// globalSetup demands a live test database; the webhook handler seam is
// pure HTTP + injected deps, no Sequelize/Redis/Temporal).
// Use it with:
//   npx vitest --config vitest.whatsapp.config.mjs --run
export default defineConfig({
  resolve: {
    alias: {
      "@connectors": path.resolve(__dirname, "./src"),
    },
  },
  test: {
    environment: "node",
    // Glob, not a literal: any future whatsapp test file under webhooks/
    // joins the lane automatically (a literal include silently skips it).
    include: ["src/api/webhooks/**/*whatsapp*.test.ts"],
    passWithNoTests: false,
  },
});
