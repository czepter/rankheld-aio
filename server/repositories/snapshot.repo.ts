import { and, desc, eq, gte } from "drizzle-orm";

import { db } from "#server/db";
import {
  pageSnapshots,
  projectSnapshots,
  querySnapshots,
  queryVolatilities,
} from "#server/db/schema.postgres";

export type ProjectSnapshotRow = typeof projectSnapshots.$inferSelect;
export type QuerySnapshotRow = typeof querySnapshots.$inferSelect;
export type PageSnapshotRow = typeof pageSnapshots.$inferSelect;
export type QueryVolatilityRow = typeof queryVolatilities.$inferSelect;

export type ProjectSnapshotInsert = typeof projectSnapshots.$inferInsert;
export type QuerySnapshotInsert = typeof querySnapshots.$inferInsert;
export type PageSnapshotInsert = typeof pageSnapshots.$inferInsert;
export type QueryVolatilityInsert = typeof queryVolatilities.$inferInsert;

/**
 * The single most recent project snapshot, newest `valid_for_date` first and
 * newest `calculated_at` breaking ties.
 *
 * NOTE: there is no date predicate here, and there never was one — this is a
 * verbatim move of the query from cache-warm.ts. `project_snapshots` is a
 * TimescaleDB hypertable chunked on `valid_for_date` in 30-day partitions, so
 * this scans every chunk the project has ever had in order to return one row.
 * That is the same shape as the out-of-memory failures this database has hit
 * before (SQLSTATE 53200, from queries touching too many chunks).
 *
 * It is left as-is deliberately: the sub-project moving these callers onto the
 * service layer preserves behavior rather than repairing it, and its current
 * result is frozen by
 * server/workers/processors/__tests__/cache-warm.characterization.itest.ts.
 * Bounding it is a real fix and should be a deliberate, separately-tested
 * change — see the note in docs/superpowers/notes/2026-07-26-sub-project-0-followups.md.
 */
export async function latestProjectSnapshot(
  projectId: number,
): Promise<ProjectSnapshotRow[]> {
  return db
    .select()
    .from(projectSnapshots)
    .where(
      and(
        eq(projectSnapshots.projectId, projectId),
        // Lower bound so the planner can exclude chunks. Without it this read
        // every 30-day partition the project has ever had, just to return one
        // row — the shape behind this database's 53200 out-of-memory failures.
        //
        // 90 days matches the bound already used elsewhere in this codebase
        // for the same reason. A snapshot older than that is not useful to
        // warm a dashboard cache with, so bounding it costs nothing in
        // practice: a project with no snapshot in 90 days now caches no
        // snapshot rather than a stale one, and the next t2-derive run writes
        // a fresh one.
        gte(projectSnapshots.validForDate, snapshotLowerBound()),
      ),
    )
    .orderBy(
      desc(projectSnapshots.validForDate),
      desc(projectSnapshots.calculatedAt),
    )
    .limit(1);
}

const LATEST_SNAPSHOT_LOOKBACK_DAYS = 90;

function snapshotLowerBound(): string {
  const date = new Date();
  date.setUTCDate(date.getUTCDate() - LATEST_SNAPSHOT_LOOKBACK_DAYS);
  return date.toISOString().slice(0, 10);
}

/**
 * Top queries by clicks for one exact `valid_for_date`. The equality predicate
 * bounds this to a single hypertable chunk.
 */
export async function topQueriesByClicks(
  projectId: number,
  validForDate: string,
  limit: number,
): Promise<QuerySnapshotRow[]> {
  return db
    .select()
    .from(querySnapshots)
    .where(
      and(
        eq(querySnapshots.projectId, projectId),
        eq(querySnapshots.validForDate, validForDate),
      ),
    )
    .orderBy(desc(querySnapshots.clicks))
    .limit(limit);
}

/**
 * Top pages by clicks for one exact `valid_for_date`. Bounded to a single
 * chunk, as above.
 */
export async function topPagesByClicks(
  projectId: number,
  validForDate: string,
  limit: number,
): Promise<PageSnapshotRow[]> {
  return db
    .select()
    .from(pageSnapshots)
    .where(
      and(
        eq(pageSnapshots.projectId, projectId),
        eq(pageSnapshots.validForDate, validForDate),
      ),
    )
    .orderBy(desc(pageSnapshots.clicks))
    .limit(limit);
}

/**
 * Delete-then-insert upsert helpers for server/services/performance/t2-derive.ts
 * across its four snapshot tables. Deletes run for the exact `(projectId,
 * validForDate)` pair (a single hypertable chunk — see the module doc comment
 * above on `latestProjectSnapshot` for the general chunk-scan rationale).
 * Multi-row `insertQuerySnapshots`, `insertPageSnapshots`, and
 * `insertQueryVolatilities` batch each table's inserts into a single statement.
 */

export async function deleteProjectSnapshot(
  projectId: number,
  validForDate: string,
): Promise<void> {
  await db
    .delete(projectSnapshots)
    .where(
      and(
        eq(projectSnapshots.projectId, projectId),
        eq(projectSnapshots.validForDate, validForDate),
      ),
    );
}

export async function insertProjectSnapshot(
  values: ProjectSnapshotInsert,
): Promise<ProjectSnapshotRow[]> {
  return db.insert(projectSnapshots).values(values).returning();
}

export async function deleteQuerySnapshots(
  projectId: number,
  validForDate: string,
): Promise<void> {
  await db
    .delete(querySnapshots)
    .where(
      and(
        eq(querySnapshots.projectId, projectId),
        eq(querySnapshots.validForDate, validForDate),
      ),
    );
}

export async function insertQuerySnapshot(
  values: QuerySnapshotInsert,
): Promise<void> {
  await db.insert(querySnapshots).values(values);
}

export async function insertQuerySnapshots(
  values: QuerySnapshotInsert[],
): Promise<void> {
  if (values.length === 0) return;
  await db.insert(querySnapshots).values(values);
}

export async function deletePageSnapshots(
  projectId: number,
  validForDate: string,
): Promise<void> {
  await db
    .delete(pageSnapshots)
    .where(
      and(
        eq(pageSnapshots.projectId, projectId),
        eq(pageSnapshots.validForDate, validForDate),
      ),
    );
}

export async function insertPageSnapshot(
  values: PageSnapshotInsert,
): Promise<void> {
  await db.insert(pageSnapshots).values(values);
}

export async function insertPageSnapshots(
  values: PageSnapshotInsert[],
): Promise<void> {
  if (values.length === 0) return;
  await db.insert(pageSnapshots).values(values);
}

export async function deleteQueryVolatilities(
  projectId: number,
  validForDate: string,
): Promise<void> {
  await db
    .delete(queryVolatilities)
    .where(
      and(
        eq(queryVolatilities.projectId, projectId),
        eq(queryVolatilities.validForDate, validForDate),
      ),
    );
}

export async function insertQueryVolatility(
  values: QueryVolatilityInsert,
): Promise<void> {
  await db.insert(queryVolatilities).values(values);
}

export async function insertQueryVolatilities(
  values: QueryVolatilityInsert[],
): Promise<void> {
  if (values.length === 0) return;
  await db.insert(queryVolatilities).values(values);
}
