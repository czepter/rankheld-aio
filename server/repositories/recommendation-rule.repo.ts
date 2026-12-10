import { asc, desc, eq, sql } from "drizzle-orm";

import { db } from "#server/db";
import { recommendationRules } from "#server/db/schema.postgres";

import type { RecommendationExecutor } from "./recommendation-run.repo";

export type RecommendationRuleRow = typeof recommendationRules.$inferSelect;
export type NewRecommendationRule = typeof recommendationRules.$inferInsert;

/** Replaces the project's rule rows with `rows`. */
export async function replaceForProject(
  executor: RecommendationExecutor,
  projectId: number,
  rows: NewRecommendationRule[],
): Promise<void> {
  await executor
    .delete(recommendationRules)
    .where(eq(recommendationRules.projectId, projectId));

  if (rows.length > 0) {
    await executor.insert(recommendationRules).values(rows);
  }
}

/** Largest clicks at stake first, then the larger count, then the key. */
export async function listByProject(
  projectId: number,
): Promise<RecommendationRuleRow[]> {
  return db
    .select()
    .from(recommendationRules)
    .where(eq(recommendationRules.projectId, projectId))
    .orderBy(
      sql`${recommendationRules.clicksAtStake} DESC NULLS LAST`,
      desc(recommendationRules.count),
      asc(recommendationRules.ruleKey),
    );
}
