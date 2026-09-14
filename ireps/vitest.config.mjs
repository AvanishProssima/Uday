import { defineConfig } from "vitest/config";

// DB-free, browser-free: the driver seam keeps every test hermetic (#205).
export default defineConfig({
  test: {
    environment: "node",
    include: ["src/**/*.test.ts"],
  },
});
