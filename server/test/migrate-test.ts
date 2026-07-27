// Migration runner for the integration-test database.
// Invoked by `pnpm db:test:migrate`.
//
// Routes through resolveTestDatabaseUrl so the migration command inherits
// the same _test-suffix safety guard as the integration tests themselves —
// a misconfigured TEST_DATABASE_URL can never point migrations (and their
// TRUNCATEs) at the wrong database.

import "dotenv/config";

import { runMigrations } from "#server/db/run-migrations";
import { resolveTestDatabaseUrl } from "#server/test/env";

const url = resolveTestDatabaseUrl();
if (!url) {
  throw new Error(
    "TEST_DATABASE_URL is required to run test migrations. Set it in .env.",
  );
}

process.env.DATABASE_URL = url;

async function main() {
  await runMigrations(url);
  console.log("postgres test migrations applied");
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
