import { eq } from "drizzle-orm";

import { db } from "#server/db";
import { recommendationRuns } from "#server/db/schema.postgres";

export type RecommendationRunRow = typeof recommendationRuns.$inferSelect;
export type NewRecommendationRun = typeof recommendationRuns.$inferInsert;

/** `db` or a `db.transaction(...)` handle. */
export type RecommendationExecutor = Omit<typeof db, "$client">;

/**
 * Runs `work` in one transaction. The recommendation repositories take the
 * handle, so the job writes rules, cards and steps all-or-nothing without the
 * service touching the database client.
 */
export async function inTransaction<T>(
  work: (tx: RecommendationExecutor) => Promise<T>,
): Promise<T> {
  return db.transaction(async (tx) => work(tx));
}

export async function findByProject(
  projectId: number,
): Promise<RecommendationRunRow | null> {
  const rows = await db
    .select()
    .from(recommendationRuns)
    .where(eq(recommendationRuns.projectId, projectId))
    .limit(1);

  return rows[0] ?? null;
}

/** One row per project: the latest run and the window it looked at. */
export async function upsert(
  executor: RecommendationExecutor,
  row: NewRecommendationRun,
): Promise<void> {
  await executor
    .insert(recommendationRuns)
    .values(row)
    .onConflictDoUpdate({
      target: recommendationRuns.projectId,
      set: {
        computedAt: row.computedAt,
        windowStart: row.windowStart ?? null,
        windowEnd: row.windowEnd ?? null,
      },
    });
}
