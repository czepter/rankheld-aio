import { and, desc, eq, gt } from "drizzle-orm";

import { db } from "#server/db";
import { syncEvents } from "#server/db/schema.postgres";

export type SyncEventRow = typeof syncEvents.$inferSelect;

/**
 * A project's sync events newest-id-first, optionally starting strictly
 * after `cursorId`. Consumed by the MCP
 * `syncEventRepository.listSyncEventsForUser`
 * (`rankheld_list_sync_events`). The caller decides how many rows to
 * over-fetch to detect a next page (the original code passes `limit + 1`
 * and slices) — this repository fetches exactly `limit` rows.
 */
export async function listByProjectPaged(
  projectId: number,
  options: { cursorId?: number | null; limit: number },
): Promise<SyncEventRow[]> {
  const where =
    options.cursorId && Number.isFinite(options.cursorId)
      ? and(eq(syncEvents.projectId, projectId), gt(syncEvents.id, options.cursorId))
      : eq(syncEvents.projectId, projectId);

  return db
    .select()
    .from(syncEvents)
    .where(where)
    .orderBy(desc(syncEvents.id))
    .limit(options.limit);
}
