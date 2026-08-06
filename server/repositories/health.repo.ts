import { sql } from "drizzle-orm";

import { db } from "#server/db";

/**
 * The two database reads behind GET /api/health.
 *
 * Both are deliberately O(1). A health endpoint is polled by Docker/Coolify
 * every few seconds for the lifetime of the deployment, so anything that
 * touches an application table — even a `count(*)` on a small one — is a
 * standing load that grows with the data. `select 1` proves the pool can hand
 * out a connection and the server can answer on it, which is the only thing
 * "is the database reachable" means.
 */

/**
 * Cheapest possible round trip: no table, no planner work, no locks.
 * Deliberately NOT `select count(*) from ...` — see the header.
 */
export async function ping(): Promise<void> {
  await db.execute(sql`select 1`);
}

export type MigrationState = {
  /** Number of rows in drizzle's migration ledger. */
  applied: number;
  /** sha256 of the most recently applied migration file, or null if none. */
  latestHash: string | null;
  /** Epoch ms of the most recent apply, as drizzle records it. */
  latestAppliedAtMs: number | null;
};

/**
 * Reads drizzle's own migration ledger (`drizzle.__drizzle_migrations`, the
 * default schema/table for the postgres-js migrator — see
 * server/db/run-migrations.ts).
 *
 * "Applied migration version" is the row count. There is no version column;
 * the migrator appends one row per applied file, so the count is the ordinal
 * of the last file in server/db/migrations/postgres. That is exactly the
 * number you compare between two containers to tell which side of a migration
 * each one is running.
 *
 * This does NOT compare against the migration files shipped in the image. The
 * Nitro bundle does not carry the migrations folder at a path it can rely on
 * (the Dockerfile copies it in for `pnpm db:migrate` only), so a file-count
 * comparison would be right in the container and wrong under `nuxt dev` and
 * under Vitest. The applied count plus the latest hash is enough to answer
 * "same schema?" by comparing two instances against each other.
 *
 * Single scan of a table with one row per migration (36 today) — cheap enough
 * to run on the health path, and the service caches it anyway.
 */
export async function readMigrationState(): Promise<MigrationState> {
  const rows = await db.execute<{
    applied: number;
    latest_hash: string | null;
    latest_created_at: string | null;
  }>(sql`
    select
      count(*)::int as applied,
      (array_agg(hash order by created_at desc, id desc))[1] as latest_hash,
      max(created_at)::text as latest_created_at
    from drizzle."__drizzle_migrations"
  `);

  const row = rows[0];
  const latestCreatedAt = Number(row?.latest_created_at);

  return {
    applied: Number(row?.applied ?? 0),
    latestHash: row?.latest_hash ?? null,
    latestAppliedAtMs: Number.isFinite(latestCreatedAt)
      ? latestCreatedAt
      : null,
  };
}
