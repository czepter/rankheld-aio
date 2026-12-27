import {
  and,
  asc,
  count,
  desc,
  eq,
  getTableColumns,
  ne,
  sql,
} from "drizzle-orm";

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

/** A rule row without its URL list, which only `findByKey` reads. */
export type RecommendationRuleSummaryRow = Omit<RecommendationRuleRow, "urls">;

const { urls: _urls, ...summaryColumns } = getTableColumns(recommendationRules);

/** One rule of a project, with the URLs it counted. */
export async function findByKey(
  projectId: number,
  ruleKey: string,
): Promise<RecommendationRuleRow | null> {
  const rows = await db
    .select()
    .from(recommendationRules)
    .where(
      and(
        eq(recommendationRules.projectId, projectId),
        eq(recommendationRules.ruleKey, ruleKey),
      ),
    )
    .limit(1);

  return rows[0] ?? null;
}

/** Largest clicks at stake first, then the larger count, then the key. */
export async function listByProject(
  projectId: number,
): Promise<RecommendationRuleSummaryRow[]> {
  return db
    .select(summaryColumns)
    .from(recommendationRules)
    .where(eq(recommendationRules.projectId, projectId))
    .orderBy(
      sql`${recommendationRules.clicksAtStake} DESC NULLS LAST`,
      desc(recommendationRules.count),
      asc(recommendationRules.ruleKey),
    );
}

/** Count of non-"tidy" ("fix") rules for a project; matches `toRule` section mapping. */
export async function countFixByProject(projectId: number): Promise<number> {
  const [row] = await db
    .select({ total: count() })
    .from(recommendationRules)
    .where(
      and(
        eq(recommendationRules.projectId, projectId),
        ne(recommendationRules.section, "tidy"),
      ),
    );

  return Number(row?.total ?? 0);
}
