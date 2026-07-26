import { runMigrations } from "../db/run-migrations";

import { resolveTestDatabaseUrl } from "./env";

/**
 * Runs once per Vitest invocation, before any worker starts. Applying
 * migrations here keeps individual suites from racing each other.
 */
export default async function setup() {
  const url = resolveTestDatabaseUrl();
  if (!url) {
    console.warn(
      "\n[integration] TEST_DATABASE_URL is not set — integration tests will skip.\n" +
        "Set TEST_DATABASE_URL in .env to enable them.\n",
    );
    return;
  }

  await runMigrations(url);
}
