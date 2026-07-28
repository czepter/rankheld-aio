import { and, desc, eq, gte, inArray } from "drizzle-orm";

import { db } from "#server/db";
import { serpRankings } from "#server/db/schema.postgres";

export type SerpRankingRow = typeof serpRankings.$inferSelect;

/**
 * `serp_rankings` is a technical-unit-keyed T1 table (one row per
 * `serpKeywordId`/`date`), not a hypertable chunked independently per
 * project, but every date-range method below still keeps its bound as a SQL
 * predicate rather than a JS filter, matching the rest of this codebase's
 * hypertable-adjacent tables.
 */

/** Most recent measured day for a technical unit. Consumed by `getTrackedKeywordSnapshot`. */
export async function findLatestBySerpKeywordId(
  serpKeywordId: number,
): Promise<SerpRankingRow | undefined> {
  const rows = await db
    .select()
    .from(serpRankings)
    .where(eq(serpRankings.serpKeywordId, serpKeywordId))
    .orderBy(desc(serpRankings.date))
    .limit(1);

  return rows[0];
}

/** Most recent `limit` measured days for a technical unit, newest first. Consumed by `getTrackedKeywordDetail`. */
export async function listRecentBySerpKeywordId(
  serpKeywordId: number,
  limit: number,
): Promise<SerpRankingRow[]> {
  return db
    .select()
    .from(serpRankings)
    .where(eq(serpRankings.serpKeywordId, serpKeywordId))
    .orderBy(desc(serpRankings.date))
    .limit(limit);
}

/** Measured days for a technical unit on/after `sinceDate`, oldest first. Consumed by `getTrackedKeywordHistory`. */
export async function listBySerpKeywordIdSinceDate(
  serpKeywordId: number,
  sinceDate: string,
): Promise<SerpRankingRow[]> {
  return db
    .select()
    .from(serpRankings)
    .where(
      and(eq(serpRankings.serpKeywordId, serpKeywordId), gte(serpRankings.date, sinceDate)),
    )
    .orderBy(serpRankings.date);
}

/**
 * Every measured day for a fixed set of technical units, newest first.
 * Consumed by `listTrackedKeywordDtos` (reduced in JS to the latest two days
 * per unit) and by `latestSerpItemsByKeyword` in
 * server/utils/tracked-competitors.ts (reduced to the single latest day per
 * unit). Returns `[]` without querying when `serpKeywordIds` is empty.
 */
export async function listBySerpKeywordIds(
  serpKeywordIds: number[],
): Promise<SerpRankingRow[]> {
  if (serpKeywordIds.length === 0) return [];
  return db
    .select()
    .from(serpRankings)
    .where(inArray(serpRankings.serpKeywordId, serpKeywordIds))
    .orderBy(desc(serpRankings.date));
}

export type DateItemsRow = { date: string; items: unknown };

/**
 * `(date, items)` pairs for a fixed set of technical units on/after
 * `sinceDate`, oldest first. Consumed by `getProjectSerpTrend`, which groups
 * by date in JS. Returns `[]` without querying when `serpKeywordIds` is
 * empty.
 */
export async function listDateItemsBySerpKeywordIdsSinceDate(
  serpKeywordIds: number[],
  sinceDate: string,
): Promise<DateItemsRow[]> {
  if (serpKeywordIds.length === 0) return [];
  return db
    .select({ date: serpRankings.date, items: serpRankings.items })
    .from(serpRankings)
    .where(
      and(
        inArray(serpRankings.serpKeywordId, serpKeywordIds),
        gte(serpRankings.date, sinceDate),
      ),
    )
    .orderBy(serpRankings.date);
}
