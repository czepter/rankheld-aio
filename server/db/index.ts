// PostgreSQL Drizzle client.

import "dotenv/config";

import { AsyncLocalStorage } from "node:async_hooks";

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

/**
 * Optional pool ceiling, honoured only when DB_POOL_MAX is set; production is
 * unchanged (postgres-js defaults to 10).
 *
 * Vitest isolates modules per test file, so every integration test file
 * re-imports this module and opens its OWN pool, and nothing closes them. At
 * the default of 10 connections a 50-file run reaches for 500 against a server
 * allowing 100, and starts failing around the 30th file with connection errors
 * that look exactly like database corruption — the symptom that was
 * misdiagnosed as environmental repeatedly. server/test/setup-integration.ts
 * pins this to 1 for the integration project.
 */
const poolMax = Number(process.env.DB_POOL_MAX);
const client = postgres(url, {
  prepare: false,
  ...(Number.isFinite(poolMax) && poolMax > 0 ? { max: poolMax } : {}),
});
const rootDb = drizzlePostgres(client, { schema: postgresSchema });
type Database = typeof rootDb;

/**
 * The transaction `runInTransaction` opened for the current async call chain.
 * While it is set, `db` forwards to it, so repositories that import `db` take
 * part in the transaction without having to be handed a handle.
 */
const transactionScope = new AsyncLocalStorage<Database>();

export const db: Database = new Proxy(rootDb, {
  get(target, property) {
    const active = transactionScope.getStore() ?? target;
    const value = Reflect.get(active, property, active);
    // `$client` is itself a function (the postgres-js client): keep it as is.
    return typeof value === "function" && property !== "$client"
      ? value.bind(active)
      : value;
  },
});

/**
 * Runs `fn` in one transaction. Every `db` call made inside it (however deep
 * in the call chain) uses that transaction; nested calls become savepoints.
 */
export function runInTransaction<T>(fn: () => Promise<T>): Promise<T> {
  // `db`, not `rootDb`: inside a transaction that opens a savepoint on the same
  // connection. `rootDb` would take a second one that cannot see the outer
  // writes, and wait for it forever once the pool is used up.
  return db.transaction((tx) =>
    transactionScope.run(tx as unknown as Database, fn),
  );
}
export const schema: Schema = postgresSchema;
