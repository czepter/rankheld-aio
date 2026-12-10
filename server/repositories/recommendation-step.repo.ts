import { inArray, sql } from "drizzle-orm";

import { db } from "#server/db";
import { recommendationSteps } from "#server/db/schema.postgres";

import type { RecommendationExecutor } from "./recommendation-run.repo";

export type RecommendationStepRow = typeof recommendationSteps.$inferSelect;
export type NewRecommendationStep = typeof recommendationSteps.$inferInsert;

export async function listByCardIds(
  cardIds: number[],
): Promise<RecommendationStepRow[]> {
  if (cardIds.length === 0) return [];

  return db
    .select()
    .from(recommendationSteps)
    .where(inArray(recommendationSteps.cardId, cardIds))
    .orderBy(recommendationSteps.firstSeenAt, recommendationSteps.stepKey);
}

/**
 * Inserts new steps and updates the rest, keyed on (card, step). `firstSeenAt`
 * is never touched on an update.
 */
export async function upsertMany(
  executor: RecommendationExecutor,
  rows: NewRecommendationStep[],
): Promise<void> {
  if (rows.length === 0) return;

  await executor
    .insert(recommendationSteps)
    .values(rows)
    .onConflictDoUpdate({
      target: [recommendationSteps.cardId, recommendationSteps.stepKey],
      set: {
        source: sql`excluded.source`,
        status: sql`excluded.status`,
        params: sql`excluded.params`,
        suggestions: sql`excluded.suggestions`,
        nextCheck: sql`excluded.next_check`,
        doneAt: sql`excluded.done_at`,
      },
    });
}
