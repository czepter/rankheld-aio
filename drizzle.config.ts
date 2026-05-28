// drizzle-kit config.
//
// Pick the dialect via DB_DIALECT (defaults to "sqlite"). Schema and
// migration output folder are dialect-specific so both can coexist.
//
//   DB_DIALECT=sqlite pnpm db:generate     -> migrations/sqlite/
//   DB_DIALECT=postgres pnpm db:generate   -> migrations/postgres/

import "dotenv/config";
import { defineConfig } from "drizzle-kit";

const dialect = (process.env.DB_DIALECT ?? "sqlite") as "sqlite" | "postgres";

const url = process.env.DATABASE_URL ?? "file:./local.db";

export default defineConfig(
  dialect === "postgres"
    ? {
        dialect: "postgresql",
        schema: "./server/db/schema.postgres.ts",
        out: "./server/db/migrations/postgres",
        dbCredentials: { url },
        casing: "snake_case",
      }
    : {
        dialect: "sqlite",
        schema: "./server/db/schema.sqlite.ts",
        out: "./server/db/migrations/sqlite",
        dbCredentials: {
          url: url.replace(/^file:/, "").replace(/^sqlite:/, ""),
        },
        casing: "snake_case",
      },
);
