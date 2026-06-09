// Migration runner. Invoked by `pnpm db:migrate`.

import "dotenv/config";

import { migrate as migratePostgres } from "drizzle-orm/postgres-js/migrator";
import { drizzle as drizzlePostgres } from "drizzle-orm/postgres-js";
import postgres from "postgres";

const url = process.env.DATABASE_URL;
if (!url) {
  throw new Error("DATABASE_URL is required for migrations");
}

async function main() {
  const client = postgres(url, { max: 1 });
  const db = drizzlePostgres(client);
  await migratePostgres(db, {
    migrationsFolder: "./server/db/migrations/postgres",
  });
  await client.end();
  console.log("postgres migrations applied");
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
