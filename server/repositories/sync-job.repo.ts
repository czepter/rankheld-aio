import { and, desc, eq, inArray, sql } from "drizzle-orm";

import { db } from "#server/db";
import { syncJobs } from "#server/db/schema.postgres";

export type LatestCompletedSyncRow = {
  projectId: number;
  lastSyncAt: Date | null;
};

/**
 * Newest `completed_at` per project, restricted to `status = "completed"`
 * jobs for the given properties. Consumed by
 * server/services/projects/sync-status.ts, which this replaced the
 * query half of.
 *
 * `MAX(${syncJobs.completedAt})` comes back over the wire as a naive
 * `timestamp without time zone` STRING (e.g. "2026-07-14 03:00:00"), not a
 * Date — Postgres/postgres-js never parses aggregate results using the
 * column's Drizzle decoder. Left alone, `new Date(thatString)` is parsed in
 * HOST-LOCAL time, which silently disagrees with the typed-column read of
 * the same underlying value (parsed as UTC). `.mapWith(syncJobs.completedAt)`
 * forces the aggregate through the exact same `PgTimestamp#mapFromDriverValue`
 * decoder Drizzle already uses for the typed column, so both reads produce
 * the same instant regardless of host timezone.
 */
export async function latestCompletedByPropertyIds(
  propertyIds: number[],
): Promise<LatestCompletedSyncRow[]> {
  if (propertyIds.length === 0) return [];

  return db
    .select({
      projectId: sql<number>`${syncJobs.projectId}`.as("projectId"),
      lastSyncAt: sql<Date | null>`MAX(${syncJobs.completedAt})`
        .mapWith(syncJobs.completedAt)
        .as("lastSyncAt"),
    })
    .from(syncJobs)
    .where(
      and(
        inArray(syncJobs.projectGscPropertyId, propertyIds),
        eq(syncJobs.status, "completed"),
      ),
    )
    .groupBy(sql`${syncJobs.projectId}`);
}

/**
 * ADDITIVE (sub-project 5, workers-onto-service-layer): updates the
 * highest-id `syncJobs` row for a property+kind. Moved verbatim from
 * `updateBackfillJobStatus` in server/workers/processors/gsc-backfill.ts —
 * the `select max(id) ... where project_gsc_property_id = ? and kind = ?`
 * subquery targets the same "latest job of this kind" row the original
 * inline `sql` template did.
 */
export async function updateLatestByPropertyAndKind(
  projectGscPropertyId: number,
  kind: string,
  values: Partial<typeof syncJobs.$inferInsert>,
): Promise<void> {
  await db
    .update(syncJobs)
    .set(values)
    .where(
      sql`${syncJobs.id} = (
        select max(${syncJobs.id})
        from ${syncJobs}
        where ${syncJobs.projectGscPropertyId} = ${projectGscPropertyId}
          and ${syncJobs.kind} = ${kind}
      )`,
    )
    .execute();
}

export type LatestKindStatusRow = {
  id: number;
  kind: string;
  status: string;
  payload: unknown;
};

/**
 * ADDITIVE (sub-project 5): every `syncJobs` row for a property restricted to
 * `kind IN (kinds)`, newest-id first. Moved verbatim (query shape) from
 * `loadCompletedUnassignedBackfillLevels` in
 * server/workers/processors/gsc-backfill.ts — that function's own
 * first-seen-per-kind reduction stays in the service layer, not here.
 */
/**
 * ADDITIVE (server/utils/project-gsc-sync split): bulk-inserts sync job rows
 * — moved verbatim from `queueProjectGscBackfillForProject`'s
 * `db.insert(syncJobs).values([...]).execute()` calls (both the single
 * incremental-job insert and the seven-level backfill insert).
 */
export async function insertJobs(
  values: (typeof syncJobs.$inferInsert)[],
): Promise<{ id: number; kind: string }[]> {
  if (values.length === 0) return [];
  return db
    .insert(syncJobs)
    .values(values)
    .returning({ id: syncJobs.id, kind: syncJobs.kind });
}

export type SyncJobRow = typeof syncJobs.$inferSelect;

/**
 * ADDITIVE (server/utils/project-gsc-sync split): every sync job row for a
 * property, newest-id first — moved verbatim from `getLatestBackfillJobs`'s
 * `db.select().from(syncJobs).where(eq(projectGscPropertyId)).orderBy(desc(id))`.
 */
export async function allByPropertyIdDesc(
  projectGscPropertyId: number,
): Promise<SyncJobRow[]> {
  return db
    .select()
    .from(syncJobs)
    .where(eq(syncJobs.projectGscPropertyId, projectGscPropertyId))
    .orderBy(desc(syncJobs.id))
    .execute();
}

/**
 * The newest sync job row per `kind` for a property, returned newest-id first.
 * Uses `DISTINCT ON (kind)` ordered `(kind, id DESC)` inside a subquery with an
 * outer `ORDER BY id DESC` so:
 * - Only one row per distinct `kind` (≤15 rows) is shipped instead of full job
 *   history.
 * - No `kind IN (...)` filter drops legacy bare-level kinds (e.g. `"daily"`).
 * - Outer `ORDER BY id DESC` breaks cross-kind ties by newest `id` (e.g. a
 *   newer `"gsc-backfill:daily"` beats an older legacy bare `"daily"` row, even
 *   though `"daily" < "gsc-backfill:daily"` lexicographically).
 */
export async function latestPerKindByPropertyId(
  projectGscPropertyId: number,
): Promise<SyncJobRow[]> {
  const latest = db
    .selectDistinctOn([syncJobs.kind])
    .from(syncJobs)
    .where(eq(syncJobs.projectGscPropertyId, projectGscPropertyId))
    .orderBy(syncJobs.kind, desc(syncJobs.id))
    .as("latest");

  return db.select().from(latest).orderBy(desc(latest.id)).execute();
}

/**
 * ADDITIVE (server/utils/project-gsc-sync split): the newest sync job row
 * for a property+kind — moved verbatim from `getLatestProjectSyncJob`'s
 * `db.select().from(syncJobs).where(and(eq(propertyId), eq(kind))).orderBy(desc(id)).limit(1)`.
 */
export async function latestByPropertyAndKind(
  projectGscPropertyId: number,
  kind: string,
): Promise<SyncJobRow | null> {
  const rows = await db
    .select()
    .from(syncJobs)
    .where(
      and(
        eq(syncJobs.projectGscPropertyId, projectGscPropertyId),
        eq(syncJobs.kind, kind),
      ),
    )
    .orderBy(desc(syncJobs.id))
    .limit(1)
    .execute();

  return rows[0] ?? null;
}

export async function latestRowsByPropertyAndKinds(
  projectGscPropertyId: number,
  kinds: string[],
): Promise<LatestKindStatusRow[]> {
  if (kinds.length === 0) return [];

  return db
    .select({
      id: syncJobs.id,
      kind: syncJobs.kind,
      status: syncJobs.status,
      payload: syncJobs.payload,
    })
    .from(syncJobs)
    .where(
      and(
        eq(syncJobs.projectGscPropertyId, projectGscPropertyId),
        inArray(syncJobs.kind, kinds),
      ),
    )
    .orderBy(desc(syncJobs.id))
    .execute();
}

export async function findById(id: number): Promise<SyncJobRow | null> {
  const rows = await db
    .select()
    .from(syncJobs)
    .where(eq(syncJobs.id, id))
    .limit(1);
  return rows[0] ?? null;
}

/**
 * Changes one row from its current state: the row stays locked between read
 * and write, so two writers cannot lose each other's change. Returns the row as
 * it was, or null when it does not exist.
 */
export async function updateByIdLocked(
  id: number,
  reduce: (row: SyncJobRow) => Partial<typeof syncJobs.$inferInsert>,
): Promise<{ before: SyncJobRow; after: SyncJobRow } | null> {
  return db.transaction(async (tx) => {
    const [before] = await tx
      .select()
      .from(syncJobs)
      .where(eq(syncJobs.id, id))
      .for("update");
    if (!before) return null;

    const [after] = await tx
      .update(syncJobs)
      .set(reduce(before))
      .where(eq(syncJobs.id, id))
      .returning();
    return { before, after: after! };
  });
}
