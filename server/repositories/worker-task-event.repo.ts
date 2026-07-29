import { and, desc, eq, sql } from "drizzle-orm";

import { db } from "#server/db";
import { workerTaskEvents } from "#server/db/schema.postgres";

export type WorkerTaskEventRow = typeof workerTaskEvents.$inferSelect;

export type WorkerTaskEventFilters = {
  taskName?: string | null;
  eventType?: string | null;
  status?: string | null;
  source?: string | null;
};

/**
 * Every worker task event, newest-first, matching all of the given filters
 * (a filter is skipped when its value is null/undefined). Paged by
 * limit/offset — callers own bounds-checking `page`/`pageSize`.
 */
export async function listPaged(
  filters: WorkerTaskEventFilters,
  page: number,
  pageSize: number,
): Promise<WorkerTaskEventRow[]> {
  const conditions = [
    filters.taskName
      ? eq(workerTaskEvents.taskName, filters.taskName)
      : undefined,
    filters.eventType
      ? eq(workerTaskEvents.eventType, filters.eventType)
      : undefined,
    filters.status ? eq(workerTaskEvents.status, filters.status) : undefined,
    filters.source ? eq(workerTaskEvents.source, filters.source) : undefined,
  ].filter((c): c is NonNullable<typeof c> => c !== undefined);

  const whereClause = conditions.length > 0 ? and(...conditions) : undefined;

  return (
    db
      .select()
      .from(workerTaskEvents)
      .where(whereClause)
      // `id desc` breaks ties on equal `createdAt` timestamps -- without a
      // deterministic tiebreaker, offset pagination over rows sharing the same
      // timestamp can return the same row twice across pages or skip one,
      // since Postgres makes no ordering guarantee among equal sort keys.
      .orderBy(desc(workerTaskEvents.createdAt), desc(workerTaskEvents.id))
      .limit(pageSize)
      .offset((page - 1) * pageSize)
  );
}

/**
 * Worker task events whose `summary` JSON carries the given
 * `serpKeywordId`, newest-first, paged by limit/offset. Matches on the
 * JSONB `->>'serpKeywordId'` text extraction cast to int, same as the
 * DataForSEO admin keyword-tasks panel's original inline query.
 *
 * `worker_task_events_serp_keyword_id_idx` (migration 0034) indexes that
 * exact expression plus this ORDER BY, so the panel no longer sequentially
 * scans a table that grows with every job the worker layer runs.
 */
export async function listBySerpKeywordId(
  serpKeywordId: number,
  page: number,
  pageSize: number,
): Promise<WorkerTaskEventRow[]> {
  return (
    db
      .select()
      .from(workerTaskEvents)
      .where(
        eq(
          sql`(${workerTaskEvents.summary}->>'serpKeywordId')::int`,
          serpKeywordId,
        ),
      )
      // Same tiebreaker, same reason as `listPaged` above: SERP task events for
      // one keyword are written in bursts and routinely share a `createdAt`, so
      // offset pagination without `id desc` can hand the admin panel the same
      // row twice and drop another.
      .orderBy(desc(workerTaskEvents.createdAt), desc(workerTaskEvents.id))
      .limit(pageSize)
      .offset((page - 1) * pageSize)
  );
}
