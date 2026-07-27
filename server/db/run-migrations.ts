// Shared migration-runner logic used by both server/db/migrate.ts (dev/prod,
// DATABASE_URL) and server/test/migrate-test.ts (integration tests,
// resolveTestDatabaseUrl). Each entry point keeps its own URL resolution and
// completion log; only the postgres-client + drizzle-migrator boilerplate
// lives here.

import { migrate as migratePostgres } from "drizzle-orm/postgres-js/migrator";
import { drizzle as drizzlePostgres } from "drizzle-orm/postgres-js";
import postgres from "postgres";

export async function runMigrations(url: string): Promise<void> {
  const client = postgres(url, { max: 1 });
  const db = drizzlePostgres(client);
  await migratePostgres(db, {
    migrationsFolder: "./server/db/migrations/postgres",
  });
  await client.end();
}
