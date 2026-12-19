import {
  and,
  asc,
  desc,
  eq,
  gte,
  inArray,
  isNotNull,
  like,
  lt,
  ne,
  or,
  sql,
} from "drizzle-orm";

import { db } from "#server/db";
import { syncEvents } from "#server/db/schema.postgres";

export type SyncEventRow = typeof syncEvents.$inferSelect;

/**
 * ADDITIVE (server/utils/project-gsc-sync split): the event types the GSC
 * sync log's `type IN (...)` predicate matches, alongside the
 * `projectGscPropertyId`/`syncJobId` not-null and title-prefix predicates.
 * Kept here (not in the service) because it is part of the WHERE clause,
 * copied verbatim from `listProjectSyncEvents` in
 * server/utils/project-gsc-sync.ts.
 */
const GSC_SYNC_EVENT_TYPES = [
  "gsc-backfill-complete",
  "gsc-incremental-complete",
  // Google Analytics syncs are listed in the same log (RANKH-65).
  "ga-backfill-complete",
  "ga-incremental-complete",
  // Bing Webmaster syncs share the log; each row carries its source.
  "bing-sync-complete",
  "bing-sync-failed",
] as const;

/**
 * A project's sync events newest-id-first, optionally starting strictly
 * older than `cursorId`. Consumed by the MCP
 * `syncEventRepository.listSyncEventsForUser`
 * (`rankheld_list_sync_events`). The caller decides how many rows to
 * over-fetch to detect a next page (the original code passes `limit + 1`
 * and slices) — this repository fetches exactly `limit` rows.
 *
 * `cursorId` is filtered with `lt`, not `gt`: rows are ordered
 * `desc(id)` (newest first), so "the next page, older than what was already
 * returned" means a *smaller* id, not a larger one. This mirrors the
 * projects-list cursor defect fixed in commit 586c50d — see
 * server/services/sync-events/mcp.ts for the matching `nextCursor` half of
 * the fix (it must be the last id ON the page, not the first excluded row).
 */
export async function listByProjectPaged(
  projectId: number,
  options: { cursorId?: number | null; limit: number },
): Promise<SyncEventRow[]> {
  const where =
    options.cursorId && Number.isFinite(options.cursorId)
      ? and(
          eq(syncEvents.projectId, projectId),
          lt(syncEvents.id, options.cursorId),
        )
      : eq(syncEvents.projectId, projectId);

  return db
    .select()
    .from(syncEvents)
    .where(where)
    .orderBy(desc(syncEvents.id))
    .limit(options.limit);
}

/**
 * ADDITIVE (server/utils/project-gsc-sync split): a project's GSC-scoped
 * sync events (queued, completion, error), newest-id-first,
 * optionally starting strictly older than `cursor`. Moved verbatim (query
 * shape, including the `limit` the caller passes) from `listProjectSyncEvents`
 * in server/utils/project-gsc-sync.ts — the caller decides how many rows to
 * over-fetch to compute a next-page cursor, same as `listByProjectPaged`
 * above.
 */
export async function listGscScopedByProjectPaged(
  projectId: number,
  options: { cursor?: number | null; limit: number },
): Promise<SyncEventRow[]> {
  const whereParts = [
    eq(syncEvents.projectId, projectId),
    or(
      isNotNull(syncEvents.projectGscPropertyId),
      isNotNull(syncEvents.syncJobId),
      inArray(syncEvents.type, [...GSC_SYNC_EVENT_TYPES]),
      like(syncEvents.title, "gsc-%"),
      like(syncEvents.title, "Backfill %"),
    )!,
    // Per-step progress rows are stored from earlier syncs; only "queued"
    // among the progress events says something the log should show.
    or(ne(syncEvents.type, "progress"), like(syncEvents.title, "% queued"))!,
  ];
  if (options.cursor) {
    whereParts.push(lt(syncEvents.id, options.cursor));
  }

  return db
    .select()
    .from(syncEvents)
    .where(and(...whereParts))
    .orderBy(desc(syncEvents.id))
    .limit(options.limit)
    .execute();
}

export type SyncEventInsert = typeof syncEvents.$inferInsert;

/**
 * Append one `sync_events` row and return it. Split out of
 * server/utils/events.ts's `recordProjectSyncEvent` (spec 5.1) — that module's
 * only database call, in 328 lines that are otherwise pure event
 * constructors.
 *
 * `createdAt` is supplied by the caller rather than defaulted, because the
 * event's own `timestamp` is the moment the thing happened and the row's
 * insert time is not. A worker that publishes late must not backdate itself
 * into the wrong position in a project's log.
 */
export async function insertEvent(
  values: SyncEventInsert,
): Promise<SyncEventRow | undefined> {
  const rows = await db.insert(syncEvents).values(values).returning();
  return rows[0];
}

/**
 * The given projects' failures since `since`, one row per project and type,
 * newest first: failed SERP measurements, and errors of the GSC sync (those
 * carry a property; other errors are not listed by the sync settings).
 */
export async function summarizeProblemsByProjectIds(
  projectIds: number[],
  since: Date,
  limit: number,
) {
  if (projectIds.length === 0) return [];
  /* A `timestamp` aggregate arrives as a naive string; the column's own
     decoder reads it as UTC (see gsc-daily.repo.ts). */
  const newest = sql<Date>`MAX(${syncEvents.createdAt})`;

  return db
    .select({
      projectId: syncEvents.projectId,
      type: syncEvents.type,
      count: sql<number>`COUNT(*)`.mapWith(Number),
      newestAt: newest.mapWith(syncEvents.createdAt),
    })
    .from(syncEvents)
    .where(
      and(
        inArray(syncEvents.projectId, projectIds),
        gte(syncEvents.createdAt, since),
        or(
          eq(syncEvents.type, "serp-measurement-failed"),
          and(
            eq(syncEvents.type, "error"),
            isNotNull(syncEvents.projectGscPropertyId),
          ),
        ),
      ),
    )
    .groupBy(syncEvents.projectId, syncEvents.type)
    .orderBy(
      desc(sql`MAX(${syncEvents.createdAt})`),
      asc(syncEvents.projectId),
      asc(syncEvents.type),
    )
    .limit(limit);
}

/**
 * The newest events over the given projects, newest first. Only the types the
 * start page can phrase; everything else (progress ticks, partial states) is
 * left out in the query so the limit counts what is shown.
 */
export async function listRecentByProjectIds(
  projectIds: number[],
  types: readonly string[],
  limit: number,
): Promise<
  Array<Pick<SyncEventRow, "id" | "projectId" | "type" | "createdAt">>
> {
  if (projectIds.length === 0) return [];
  return db
    .select({
      id: syncEvents.id,
      projectId: syncEvents.projectId,
      type: syncEvents.type,
      createdAt: syncEvents.createdAt,
    })
    .from(syncEvents)
    .where(
      and(
        inArray(syncEvents.projectId, projectIds),
        inArray(syncEvents.type, [...types]),
      ),
    )
    .orderBy(desc(syncEvents.createdAt), desc(syncEvents.id))
    .limit(limit);
}

/** A project's events of the given types, newest first, older than `cursor`. */
export async function listByProjectAndTypesPaged(
  projectId: number,
  types: readonly string[],
  options: { cursor?: number | null; limit: number },
): Promise<SyncEventRow[]> {
  return db
    .select()
    .from(syncEvents)
    .where(
      and(
        eq(syncEvents.projectId, projectId),
        inArray(syncEvents.type, [...types]),
        options.cursor ? lt(syncEvents.id, options.cursor) : undefined,
      ),
    )
    .orderBy(desc(syncEvents.id))
    .limit(options.limit);
}

export async function countByProjectAndTypes(
  projectId: number,
  types: readonly string[],
): Promise<number> {
  const [row] = await db
    .select({ total: sql<number>`COUNT(*)`.mapWith(Number) })
    .from(syncEvents)
    .where(
      and(
        eq(syncEvents.projectId, projectId),
        inArray(syncEvents.type, [...types]),
      ),
    );
  return row?.total ?? 0;
}
