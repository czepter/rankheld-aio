import { eq, inArray } from "drizzle-orm";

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

/**
 * A single GSC property joined with its OAuth connection (or `null` if the
 * property has none), for the worker sync path. Moved verbatim from
 * `db.query.projectGscProperties.findFirst({ with: { gscConnection: true }
 * })` in server/workers/processors/gsc-incremental.ts and
 * gsc-backfill.ts — both processors used the identical query.
 */
export async function findByIdWithConnection(projectGscPropertyId: number) {
  const property = await db.query.projectGscProperties.findFirst({
    where: eq(projectGscProperties.id, projectGscPropertyId),
    with: { gscConnection: true },
  });
  return property ?? null;
}

export type GscPropertyWithConnection = NonNullable<
  Awaited<ReturnType<typeof findByIdWithConnection>>
>;

/**
 * Marks a property's sync as completed — moved verbatim from the identical
 * `db.update(projectGscProperties).set({ lastSyncAt, lastSyncStatus
 * }).where(eq(id, projectGscPropertyId))` call duplicated in both
 * gsc-incremental.ts and gsc-backfill.ts.
 */
export async function markSyncCompleted(
  projectGscPropertyId: number,
  values: { lastSyncAt: Date; lastSyncStatus: string },
): Promise<void> {
  await db
    .update(projectGscProperties)
    .set(values)
    .where(eq(projectGscProperties.id, projectGscPropertyId))
    .execute();
}
