import path from "path";
import { defineConfig } from "vitest/config";

// Minimal config for the DB-free WhatsApp Graph client request-shape tests
// (mirrors vitest.sandbox-s3.config.mjs — the sandbox-STS precedent): the
// tests mock the fetch boundary and assert the HTTP requests the client
// sends, never real API behavior, and touch no DB/network.
// Use it with:
//   npx vitest --config vitest.whatsapp.config.mjs --run
export default defineConfig({
  test: {
    globals: true,
    environment: "node",
    include: [
      "lib/whatsapp/**/*.test.ts",
      // The WhatsApp OAuth-provider seam suite (ticket #459).
      "lib/api/oauth/providers/whatsapp.test.ts",
    ],
    // The DB-backed binding/consent/boundary/processor suites (ticket #460)
    // run under the MAIN lane (live test DB); the DB-free lane skips them.
    exclude: ["**/node_modules/**", "**/*.db.test.ts"],
    passWithNoTests: false,
  },
  resolve: {
    alias: {
      "@app": path.resolve(__dirname, "./"),
    },
  },
});
