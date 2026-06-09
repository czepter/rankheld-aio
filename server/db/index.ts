// PostgreSQL Drizzle client.

import "dotenv/config";

import { drizzle as drizzlePostgres } from "drizzle-orm/postgres-js";
import postgres from "postgres";

import * as postgresSchema from "./schema.postgres";

export type Dialect = "postgres";
export type Schema = typeof postgresSchema;

const url = process.env.DATABASE_URL;
if (!url) {
  throw new Error("DATABASE_URL is required");
}

export const dialect: Dialect = "postgres";

const client = postgres(url, { prepare: false });
export const db = drizzlePostgres(client, { schema: postgresSchema });
export const schema: Schema = postgresSchema;
