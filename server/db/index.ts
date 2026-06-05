// Dialect-aware Drizzle client.
//
// Detects the dialect from DATABASE_URL:
//   file:./local.db    -> better-sqlite3
//   sqlite:./local.db  -> better-sqlite3
//   postgres://...     -> postgres-js
//   postgresql://...   -> postgres-js
//
// We type `db` and `schema` against the SQLite shapes for editor experience —
// the postgres schema is column-compatible at the API surface (same column
// names) so consumer code reads the same regardless of dialect. When switching
// to Postgres the runtime swap is real; only the TS hints stay SQLite-flavoured.

import "dotenv/config";

import {
  drizzle as drizzleSqlite,
  type BetterSQLite3Database,
} from "drizzle-orm/better-sqlite3";
import { drizzle as drizzlePostgres } from "drizzle-orm/postgres-js";
import Database from "better-sqlite3";
import postgres from "postgres";

import * as sqliteSchema from "./schema.sqlite";
import * as postgresSchema from "./schema.postgres";

export type Dialect = "sqlite" | "postgres";
export type Schema = typeof sqliteSchema;

function detectDialect(url: string | undefined): Dialect {
  if (!url) return "sqlite";
  if (url.startsWith("postgres://") || url.startsWith("postgresql://")) {
    return "postgres";
  }
  return "sqlite";
}

const url = process.env.DATABASE_URL ?? "file:./local.db";
export const dialect: Dialect = detectDialect(url);

function buildClient(): BetterSQLite3Database<Schema> {
  if (dialect === "postgres") {
    const client = postgres(url, { prepare: false });
    return drizzlePostgres(client, {
      schema: postgresSchema,
    }) as unknown as BetterSQLite3Database<Schema>;
  }
  const filePath = url.replace(/^file:/, "").replace(/^sqlite:/, "");
  const client = new Database(filePath);
  client.pragma("journal_mode = WAL");
  client.pragma("foreign_keys = ON");
  return drizzleSqlite(client, { schema: sqliteSchema });
}

export const db = buildClient();

export const schema: Schema = (dialect === "postgres"
  ? postgresSchema
  : sqliteSchema) as unknown as Schema;
