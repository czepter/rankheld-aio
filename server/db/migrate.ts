// Migration runner. Invoked by `pnpm db:migrate`.
//
// Picks the right migration folder based on DB_DIALECT and applies all
// pending migrations against DATABASE_URL.

import "dotenv/config";

import { migrate as migrateSqlite } from "drizzle-orm/better-sqlite3/migrator";
import { migrate as migratePostgres } from "drizzle-orm/postgres-js/migrator";
import { drizzle as drizzleSqlite } from "drizzle-orm/better-sqlite3";
import { drizzle as drizzlePostgres } from "drizzle-orm/postgres-js";
import Database from "better-sqlite3";
import postgres from "postgres";

const url = process.env.DATABASE_URL ?? "file:./local.db";
const dialect = (process.env.DB_DIALECT ??
  (url.startsWith("postgres") ? "postgres" : "sqlite")) as
  | "sqlite"
  | "postgres";

async function main() {
  if (dialect === "postgres") {
    const client = postgres(url, { max: 1 });
    const db = drizzlePostgres(client);
    await migratePostgres(db, {
      migrationsFolder: "./server/db/migrations/postgres",
    });
    await client.end();
    console.log("postgres migrations applied");
    return;
  }

  const filePath = url.replace(/^file:/, "").replace(/^sqlite:/, "");
  const client = new Database(filePath);
  client.pragma("journal_mode = WAL");
  client.pragma("foreign_keys = ON");
  const db = drizzleSqlite(client);
  migrateSqlite(db, {
    migrationsFolder: "./server/db/migrations/sqlite",
  });
  client.close();
  console.log("sqlite migrations applied to", filePath);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
