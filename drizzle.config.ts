// drizzle-kit config for the PostgreSQL schema and migrations.

import "dotenv/config";
import { defineConfig } from "drizzle-kit";

const url = process.env.DATABASE_URL;
if (!url) {
  throw new Error("DATABASE_URL is required for Drizzle migrations");
}

export default defineConfig({
  dialect: "postgresql",
  schema: "./server/db/schema.postgres.ts",
  out: "./server/db/migrations/postgres",
  dbCredentials: { url },
  casing: "snake_case",
});
