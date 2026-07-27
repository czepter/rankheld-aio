import { and, eq, inArray, sql } from "drizzle-orm";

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
