import { inArray } from "drizzle-orm";

import { db } from "#server/db";
import { projectGscProperties } from "#server/db/schema.postgres";

export type GscPropertyRow = {
  id: number;
  projectId: number;
  propertyUrl: string;
  lastSyncAt: Date | null;
  lastSyncStatus: string | null;
};

/**
 * Attached GSC properties for the given projects. `lastSyncAt` is a plain
 * typed-column select, so Drizzle's own decoder (PgTimestamp#mapFromDriverValue)
 * already normalizes the naive `timestamp without time zone` string as UTC —
 * no extra mapping needed here. See gsc-daily.repo.ts / sync-job.repo.ts for
 * why the same is NOT true of `MAX(...)` aggregates.
 */
export async function findByProjectIds(
  projectIds: number[],
): Promise<GscPropertyRow[]> {
  if (projectIds.length === 0) return [];
  return db
    .select({
      id: projectGscProperties.id,
      projectId: projectGscProperties.projectId,
      propertyUrl: projectGscProperties.propertyUrl,
      lastSyncAt: projectGscProperties.lastSyncAt,
      lastSyncStatus: projectGscProperties.lastSyncStatus,
    })
    .from(projectGscProperties)
    .where(inArray(projectGscProperties.projectId, projectIds));
}
