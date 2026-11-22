import { defineConfig } from "vitest/config";

// The suite covers the experimental features (lanes, Gaps) too; test/flags.test.ts checks the default (off).
export default defineConfig({
  test: {
    include: ["test/**/*.test.ts"],
    environment: "node",
    env: { SPATIAL_VIEWS_EXPERIMENTAL: "1" },
    // A throwaway local Postgres for the PostgresStore tests (skipped when there is none).
    globalSetup: ["test/storage/pg-global.ts"],
  },
});
