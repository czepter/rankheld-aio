// Migration runner. Invoked by `pnpm db:migrate`.

import "dotenv/config";

import { runMigrations } from "#server/db/run-migrations";

const url = process.env.DATABASE_URL;
if (!url) {
  throw new Error("DATABASE_URL is required for migrations");
}

async function main() {
  await runMigrations(url);
  console.log("postgres migrations applied");
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
