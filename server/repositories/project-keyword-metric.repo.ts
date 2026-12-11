import { and, eq, inArray, sql } from "drizzle-orm";

import { db } from "#server/db";
import { projectKeywordMetrics } from "#server/db/schema.postgres";

export type ProjectKeywordMetricRow = typeof projectKeywordMetrics.$inferSelect;
export type ProjectKeywordMetricUpsert =
  typeof projectKeywordMetrics.$inferInsert;

const BATCH = 500;

/**
 * Insert or replace what a project keeps of keywords, keyed on project,
 * keyword, location and language. A newer fetch replaces every metric, empty
 * ones included: "the provider has nothing" is a result, not a gap to keep.
 */
export async function upsertMany(
  rows: ProjectKeywordMetricUpsert[],
): Promise<void> {
  for (let i = 0; i < rows.length; i += BATCH) {
    const batch = rows.slice(i, i + BATCH);
    await db
      .insert(projectKeywordMetrics)
      .values(batch)
      .onConflictDoUpdate({
        target: [
          projectKeywordMetrics.projectId,
          projectKeywordMetrics.normalizedKeyword,
          projectKeywordMetrics.locationCode,
          projectKeywordMetrics.languageCode,
        ],
        set: {
          volume: sql`excluded.volume`,
          cpc: sql`excluded.cpc`,
          competition: sql`excluded.competition`,
          difficulty: sql`excluded.difficulty`,
          intent: sql`excluded.intent`,
          intentSource: sql`excluded.intent_source`,
          monthlySearches: sql`excluded.monthly_searches`,
          nationalLocationCode: sql`excluded.national_location_code`,
          clickstream: sql`excluded.clickstream`,
          fetchedAt: sql`excluded.fetched_at`,
        },
      });
  }
}

/** The kept metrics of some keywords in one market. Project scoped. */
export async function listForKeywords(
  projectId: number,
  locationCode: number,
  languageCode: string,
  normalizedKeywords: string[],
): Promise<ProjectKeywordMetricRow[]> {
  if (normalizedKeywords.length === 0) return [];
  const rows: ProjectKeywordMetricRow[] = [];
  for (let i = 0; i < normalizedKeywords.length; i += BATCH) {
    rows.push(
      ...(await db
        .select()
        .from(projectKeywordMetrics)
        .where(
          and(
            eq(projectKeywordMetrics.projectId, projectId),
            eq(projectKeywordMetrics.locationCode, locationCode),
            eq(projectKeywordMetrics.languageCode, languageCode),
            inArray(
              projectKeywordMetrics.normalizedKeyword,
              normalizedKeywords.slice(i, i + BATCH),
            ),
          ),
        )),
    );
  }
  return rows;
}
