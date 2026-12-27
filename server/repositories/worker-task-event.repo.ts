import { and, desc, eq, gte, inArray, isNotNull, sql } from "drizzle-orm";

import { db } from "#server/db";
import { workerTaskEvents } from "#server/db/schema.postgres";

export type WorkerTaskEventRow = typeof workerTaskEvents.$inferSelect;
export type WorkerTaskEventInsert = typeof workerTaskEvents.$inferInsert;

/**
 * Legacy rows written before RANKH-191 stored `"completed"` / `"failed"` in
 * `worker_task_events.status`. Status filters expand canonical values so those
 * historical rows remain visible alongside `"success"` / `"failure"`.
 */
const LEGACY_STATUS_ALIASES: Record<string, readonly string[]> = {
  success: ["success", "completed"],
  failure: ["failure", "failed"],
};

export function expandWorkerTaskEventStatuses(status: string): string[] {
  return [...(LEGACY_STATUS_ALIASES[status] ?? [status])];
}

/**
 * Append one audit row. Split out of server/utils/worker-task-audit.ts
 * (spec 5.1), which held its own `db.insert(...)` behind a util-shaped name.
 *
 * The caller (server/services/observability/worker-task-audit.ts) swallows
 * failures deliberately: an audit write must never take down the job it is
 * describing. That decision stays there, in the service — this function
 * throws like every other repository function, so the choice to ignore the
 * error is visible at the place that makes it rather than buried in the SQL.
 */
export async function insertEvent(
  values: WorkerTaskEventInsert,
): Promise<void> {
  await db.insert(workerTaskEvents).values(values).execute();
}

/**
 * The most recent `limit` events, projected to the columns the schedule
 * "last run" derivation reads. Split out of
 * server/utils/worker-task-schedules.ts (spec 5.1) — that module's only
 * database call, in 654 lines that are otherwise cron definitions and
 * scheduling arithmetic.
 *
 * The 500-row cap is the bound, not a page: the caller
 * (`listWorkerTaskSchedulesWithLastRuns`) scans this newest-first for the
 * latest event per schedule and never paginates. It is deliberately a
 * `limit` rather than a date window, because a schedule that has not run in
 * months must still show its last run rather than "never".
 */
export async function listRecentForScheduleLastRuns(limit = 500) {
  return db
    .select({
      createdAt: workerTaskEvents.createdAt,
      taskName: workerTaskEvents.taskName,
      queueName: workerTaskEvents.queueName,
      eventType: workerTaskEvents.eventType,
      status: workerTaskEvents.status,
      cronExpression: workerTaskEvents.cronExpression,
      triggeredBy: workerTaskEvents.triggeredBy,
      jobId: workerTaskEvents.jobId,
      projectId: workerTaskEvents.projectId,
      projectGscPropertyId: workerTaskEvents.projectGscPropertyId,
      pageId: workerTaskEvents.pageId,
      durationMs: workerTaskEvents.durationMs,
      summary: workerTaskEvents.summary,
      errorMessage: workerTaskEvents.errorMessage,
    })
    .from(workerTaskEvents)
    .orderBy(desc(workerTaskEvents.createdAt), desc(workerTaskEvents.id))
    .limit(limit);
}

/**
 * `summary` payloads for every `serp-fetch` event since `since`, for the
 * DataForSEO admin cost views. Split out of server/utils/dataforseo-admin.ts
 * (spec 5.1).
 *
 * `since` is mandatory. The `listDataForSeoKeywords` version of this read had
 * NO date predicate at all — a full scan of a table that grows with every job
 * the worker layer runs, on a page an admin can refresh at will. That is the
 * same shape as the unbounded hypertable reads the hardening spec is about;
 * it was simply not on its list because this module was outside the layering
 * rule's scope.
 */
export async function listSerpFetchSummariesSince(
  since: Date,
): Promise<Array<{ createdAt: Date; summary: unknown }>> {
  return db
    .select({
      createdAt: workerTaskEvents.createdAt,
      summary: workerTaskEvents.summary,
    })
    .from(workerTaskEvents)
    .where(
      and(
        eq(workerTaskEvents.taskName, "serp-fetch"),
        gte(workerTaskEvents.createdAt, since),
      ),
    )
    .orderBy(desc(workerTaskEvents.createdAt), desc(workerTaskEvents.id));
}

/**
 * The newest failure of any of `taskNames` since `since` that carries an error
 * message, or null. For the operator mail of the SERP catch-up, which quotes
 * the last error of the day.
 */
export async function findLatestFailureSince(
  taskNames: string[],
  since: Date,
): Promise<{ createdAt: Date; errorMessage: string } | null> {
  if (taskNames.length === 0) return null;
  const [row] = await db
    .select({
      createdAt: workerTaskEvents.createdAt,
      errorMessage: workerTaskEvents.errorMessage,
    })
    .from(workerTaskEvents)
    .where(
      and(
        inArray(workerTaskEvents.taskName, taskNames),
        inArray(
          workerTaskEvents.status,
          expandWorkerTaskEventStatuses("failure"),
        ),
        isNotNull(workerTaskEvents.errorMessage),
        gte(workerTaskEvents.createdAt, since),
      ),
    )
    .orderBy(desc(workerTaskEvents.createdAt), desc(workerTaskEvents.id))
    .limit(1);
  return row?.errorMessage
    ? { createdAt: row.createdAt, errorMessage: row.errorMessage }
    : null;
}

export type WorkerTaskEventFilters = {
  taskName?: string | null;
  eventType?: string | null;
  status?: string | null;
  source?: string | null;
  /** `summary.status` of a serp-fetch event: ok | partial | failed | empty. */
  measurementStatus?: string | null;
  /** `summary.errorCode` of a serp-fetch event (normalised). */
  errorCode?: string | null;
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
    filters.status
      ? (() => {
          const statuses = expandWorkerTaskEventStatuses(filters.status);
          return statuses.length > 1
            ? inArray(workerTaskEvents.status, statuses)
            : eq(workerTaskEvents.status, statuses[0]!);
        })()
      : undefined,
    filters.source ? eq(workerTaskEvents.source, filters.source) : undefined,
    // SERP measurement diagnostics ride in `summary` (see serp-fetch events).
    filters.measurementStatus
      ? eq(
          sql`${workerTaskEvents.summary}->>'status'`,
          filters.measurementStatus,
        )
      : undefined,
    filters.errorCode
      ? eq(sql`${workerTaskEvents.summary}->>'errorCode'`, filters.errorCode)
      : undefined,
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
