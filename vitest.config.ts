import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    include: ["test/**/*.test.ts"],
    environment: "node",
    // A throwaway local Postgres for the PostgresStore tests (skipped when there is none).
    globalSetup: ["test/storage/pg-global.ts"],
  },
});
