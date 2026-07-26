// Migration runner for the integration-test database.
// Invoked by `pnpm db:test:migrate`.
//
// Routes through resolveTestDatabaseUrl so the migration command inherits
// the same _test-suffix safety guard as the integration tests themselves —
// a misconfigured TEST_DATABASE_URL can never point migrations (and their
// TRUNCATEs) at the wrong database.

import "dotenv/config";

import { migrate as migratePostgres } from "drizzle-orm/postgres-js/migrator";
import { drizzle as drizzlePostgres } from "drizzle-orm/postgres-js";
import postgres from "postgres";

import { resolveTestDatabaseUrl } from "#server/test/env";

const url = resolveTestDatabaseUrl();
if (!url) {
  throw new Error(
    "TEST_DATABASE_URL is required to run test migrations. Set it in .env.",
  );
}

process.env.DATABASE_URL = url;

async function main() {
  const client = postgres(url, { max: 1 });
  const db = drizzlePostgres(client);
  await migratePostgres(db, {
    migrationsFolder: "./server/db/migrations/postgres",
  });
  await client.end();
  console.log("postgres test migrations applied");
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
