import path from "path";
import { defineConfig } from "vitest/config";

// Minimal config for the Redis TLS-trust option test ONLY (same rationale as
// vitest.storage.config.mjs): the default vite.config.mjs globalSetup demands
// a live test database and runs Sequelize migrations, none of which this
// pure-option test needs. Keep the `@app` alias. Use it with:
//   npx vitest --config vitest.redis.config.mjs --run lib/api/redis_tls.test.ts
export default defineConfig({
  test: {
    globals: true,
    environment: "node",
    include: ["lib/api/redis_tls.test.ts"],
    passWithNoTests: false,
  },
  resolve: {
    alias: {
      "@app": path.resolve(__dirname, "./"),
    },
  },
});
