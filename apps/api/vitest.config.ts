import "dotenv/config";
import { defineConfig } from "vitest/config";
import { testDatabaseUrl } from "./test/setup/testDb.js";

/**
 * Tests never touch the dev data. They run against a separate database (`<dev db>_test`, or
 * TEST_DATABASE_URL), created and migrated once in globalSetup and truncated at the start of every run.
 */
const DATABASE_URL = testDatabaseUrl();

export default defineConfig({
  test: {
    globalSetup: ["./test/setup/globalSetup.ts"],
    env: { DATABASE_URL, NODE_ENV: "test", LOG_LEVEL: process.env.LOG_LEVEL ?? "warn" },
    fileParallelism: false, // one shared test DB: files must not race each other's job sweeps
    hookTimeout: 60_000,
  },
});
