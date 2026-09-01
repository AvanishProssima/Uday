import path from "path";
import { defineConfig } from "vitest/config";

// Minimal config for the D5 LiteLLM registration checks ONLY (same rationale
// as vitest.urlparser.config.mjs): the default vite.config.mjs globalSetup
// demands a live test database that registration-count checks must not need.
//
// Covers: the sort/regression-tripwire suite (lib/llms/utils/sort_endpoints)
// and the 11 restored endpoint test files (their live legs are gated on
// RUN_LLM_TEST=true + the deployed proxy — without it they load + register,
// which is the offline bar; the loader path itself would throw on a broken
// import or a missing registry entry).
//
// Use it with:
//   npx vitest --config vitest.litellm.config.mjs --run
export default defineConfig({
  test: {
    globals: true,
    environment: "node",
    include: [
      "lib/llms/utils/sort_endpoints.test.ts",
      "lib/model_constructors/test/endpoints/*_global_litellm.test.ts",
    ],
    passWithNoTests: false,
  },
  resolve: {
    alias: {
      "@app": path.resolve(__dirname, "./"),
    },
  },
});
