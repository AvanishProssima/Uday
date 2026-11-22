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
    // Globs, not literals: the whatsapp_bot directory (any test file joins
    // the lane automatically) + the webhook handler's own suite (a literal
    // include silently skips files — the #465 lesson).
    include: [
      "src/api/webhooks/whatsapp_bot/**/*.test.ts",
      "src/api/webhooks/webhook_whatsapp_bot.test.ts",
    ],
    passWithNoTests: false,
  },
});
