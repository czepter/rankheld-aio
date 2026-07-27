import { and, desc, eq, lt } from "drizzle-orm";

import { db } from "#server/db";
import { syncEvents } from "#server/db/schema.postgres";

export type SyncEventRow = typeof syncEvents.$inferSelect;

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
      ? and(eq(syncEvents.projectId, projectId), lt(syncEvents.id, options.cursorId))
      : eq(syncEvents.projectId, projectId);

  return db
    .select()
    .from(syncEvents)
    .where(where)
    .orderBy(desc(syncEvents.id))
    .limit(options.limit);
}
