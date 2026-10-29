import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    include: ["test/**/*.test.ts"],
    // Every suite provisions throwaway Postgres databases; parallel workers
    // exhaust the dev container's connection limit and flake collections.
    // Files run sequentially — suite wall-clock stays in the tens of seconds.
    fileParallelism: false,
  },
});
