// Migration runner. Invoked by `pnpm db:migrate`.

import "dotenv/config";

// Relative, not `#server/...`: this file runs under tsx in the production
// image, which has no tsconfig.json and no .nuxt/ to resolve the alias from.
import { runMigrations } from "./run-migrations";

const url = process.env.DATABASE_URL;
if (!url) {
  throw new Error("DATABASE_URL is required for migrations");
}

async function main(databaseUrl: string) {
  await runMigrations(databaseUrl);
  console.log("postgres migrations applied");
}

main(url).catch((err) => {
  console.error(err);
  process.exit(1);
});
