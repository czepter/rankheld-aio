import * as gscPropertyRepo from "#server/repositories/gsc-property.repo";
import { upsertGscLevelRows } from "#server/services/gsc/level-upsert";

import type { GscApiRow } from "#server/services/gsc/level-upsert";
import type { GscLevel } from "~~/shared/types/gsc";

/**
 * Thin service wrappers for server/workers/processors/gsc-incremental.ts.
 * The processor keeps its own loop/lock/progress-event orchestration; only
 * the database-touching steps route through here.
 */

export async function loadGscPropertyForSync(projectGscPropertyId: number) {
  return gscPropertyRepo.findByIdWithConnection(projectGscPropertyId);
}

export async function persistGscLevelRows(
  level: GscLevel,
  projectGscPropertyId: number,
  rows: GscApiRow[],
): Promise<void> {
  await upsertGscLevelRows(level, projectGscPropertyId, rows);
}

export async function markGscPropertySynced(
  projectGscPropertyId: number,
  completedAt: Date,
): Promise<void> {
  await gscPropertyRepo.markSyncCompleted(projectGscPropertyId, {
    lastSyncAt: completedAt,
    lastSyncStatus: "completed",
  });
}
