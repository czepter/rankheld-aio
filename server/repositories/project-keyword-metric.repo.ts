import { and, eq, inArray, sql } from "drizzle-orm";

import { db } from "#server/db";
import { projectKeywordMetrics } from "#server/db/schema.postgres";

export type ProjectKeywordMetricRow = typeof projectKeywordMetrics.$inferSelect;
export type ProjectKeywordMetricUpsert =
  typeof projectKeywordMetrics.$inferInsert;

const BATCH = 500;

/**
 * Insert or replace what a project keeps of keywords, keyed on project,
 * keyword, location and language.
 *
 * - A newer fetch replaces every metric, empty ones included: "the provider has
 *   nothing" is a result, not a gap to keep. An older fetch never replaces a
 *   newer one (a late retry or a reopened old search must not roll metrics
 *   back).
 * - `keepEnrichment`: the rows come from a result that has no difficulty and no
 *   intent to give (the basic Google Ads fallback). Then a stored difficulty
 *   and intent stay, where a null would wipe them.
 * - `partial`: the rows come from a table that only shows volume, CPC and
 *   difficulty (domain research, keyword gap). Competition, intent and the
 *   monthly trend stay as they are, and so does a number the table left empty.
 */
export async function upsertMany(
  rows: ProjectKeywordMetricUpsert[],
  options: { keepEnrichment?: boolean; partial?: boolean } = {},
): Promise<void> {
  const keep = options.keepEnrichment === true;
  const table = projectKeywordMetrics;
  const partial = {
    volume: sql`coalesce(excluded.volume, ${table.volume})`,
    cpc: sql`coalesce(excluded.cpc, ${table.cpc})`,
    difficulty: sql`coalesce(excluded.difficulty, ${table.difficulty})`,
    nationalLocationCode: sql`excluded.national_location_code`,
    // The flag describes the volume, so it only moves with one.
    clickstream: sql`CASE WHEN excluded.volume IS NULL THEN ${table.clickstream} ELSE excluded.clickstream END`,
    fetchedAt: sql`excluded.fetched_at`,
  };
  for (let i = 0; i < rows.length; i += BATCH) {
    const batch = rows.slice(i, i + BATCH);
    await db
      .insert(table)
      .values(batch)
      .onConflictDoUpdate({
        target: [
          table.projectId,
          table.normalizedKeyword,
          table.locationCode,
          table.languageCode,
        ],
        set: options.partial
          ? partial
          : {
              volume: sql`excluded.volume`,
              cpc: sql`excluded.cpc`,
              competition: sql`excluded.competition`,
              difficulty: keep
                ? sql`coalesce(excluded.difficulty, ${table.difficulty})`
                : sql`excluded.difficulty`,
              intent: keep
                ? sql`coalesce(excluded.intent, ${table.intent})`
                : sql`excluded.intent`,
              intentSource: keep
                ? sql`CASE WHEN excluded.intent IS NULL THEN ${table.intentSource} ELSE excluded.intent_source END`
                : sql`excluded.intent_source`,
              monthlySearches: sql`excluded.monthly_searches`,
              nationalLocationCode: sql`excluded.national_location_code`,
              clickstream: sql`excluded.clickstream`,
              fetchedAt: sql`excluded.fetched_at`,
            },
        setWhere: sql`excluded.fetched_at >= ${table.fetchedAt}`,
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
