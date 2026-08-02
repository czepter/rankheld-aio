import { and, desc, eq, gte, inArray } from "drizzle-orm";

import { db } from "#server/db";
import { serpRankings } from "#server/db/schema.postgres";
import { subtractDaysIso } from "#server/utils/date-window";

export type SerpRankingRow = typeof serpRankings.$inferSelect;

export type UpsertRankingInput = {
  serpKeywordId: number;
  date: string;
  items: unknown;
  features: string[];
  featureItems: unknown;
  resultCount: number;
  seResultsCount: number | null;
  checkUrl: string | null;
  itemTypes: string[];
  spellCorrection: string | null;
  refinementChips: string[];
  topDomain: string | null;
  topDomainRank: number | null;
  providerTaskId: string | null;
  rawStorageKey: string | null;
};

/**
 * ADDITIVE (server/utils/serp-import split): upsert a `serp_rankings` row,
 * keyed on the `(serpKeywordId, date)` unique index. Moved verbatim from
 * `importSerpResult` in server/utils/serp-import.ts — same conflict target,
 * same `set` clause (including `fetchedAt: new Date()` only on update, not
 * on the initial insert's column list).
 */
export async function upsertRanking(row: UpsertRankingInput): Promise<void> {
  await db
    .insert(serpRankings)
    .values(row)
    .onConflictDoUpdate({
      target: [serpRankings.serpKeywordId, serpRankings.date],
      set: {
        items: row.items,
        features: row.features,
        featureItems: row.featureItems,
        resultCount: row.resultCount,
        seResultsCount: row.seResultsCount,
        checkUrl: row.checkUrl,
        itemTypes: row.itemTypes,
        spellCorrection: row.spellCorrection,
        refinementChips: row.refinementChips,
        topDomain: row.topDomain,
        topDomainRank: row.topDomainRank,
        providerTaskId: row.providerTaskId,
        rawStorageKey: row.rawStorageKey,
        fetchedAt: new Date(),
      },
    });
}

export type RankingPayloadExtras = {
  serpKeywordId: number;
  date: string;
  items: unknown;
  features: string[];
  featureItems: unknown;
  resultCount: number;
  seResultsCount: number | null;
  checkUrl: string | null;
  itemTypes: string[];
  spellCorrection: string | null;
  refinementChips: string[];
  topDomain: string | null;
  topDomainRank: number | null;
};

/**
 * Backfill-only update of an existing `serp_rankings` row's parsed-payload
 * columns, by `(serpKeywordId, date)`. Deliberately NOT `upsertRanking`:
 * that function always bumps `fetchedAt` and rewrites `providerTaskId`/
 * `rawStorageKey` on every call, which is correct for a live import but
 * would corrupt `measuredAt` (SerpSnapshot reads `fetchedAt` as "when was
 * this actually measured") on every historical row a backfill touches. This
 * is a plain column UPDATE — no side columns, safe to run and re-run.
 */
export async function updateRankingPayloadExtras(
  row: RankingPayloadExtras,
): Promise<void> {
  await db
    .update(serpRankings)
    .set({
      items: row.items,
      features: row.features,
      featureItems: row.featureItems,
      resultCount: row.resultCount,
      seResultsCount: row.seResultsCount,
      checkUrl: row.checkUrl,
      itemTypes: row.itemTypes,
      spellCorrection: row.spellCorrection,
      refinementChips: row.refinementChips,
      topDomain: row.topDomain,
      topDomainRank: row.topDomainRank,
    })
    .where(
      and(
        eq(serpRankings.serpKeywordId, row.serpKeywordId),
        eq(serpRankings.date, row.date),
      ),
    );
}

/**
 * Default lookback for `listBySerpKeywordIds` callers that only need the
 * latest one or two measured days -- see that function's doc comment for
 * why 90 days is a safe margin over the slowest ("low") fetch cadence.
 */
export const RECENT_RANKINGS_LOOKBACK_DAYS = 90;

export function recentRankingsLowerBound(): string {
  return subtractDaysIso(
    new Date().toISOString().slice(0, 10),
    RECENT_RANKINGS_LOOKBACK_DAYS,
  );
}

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
      and(
        eq(serpRankings.serpKeywordId, serpKeywordId),
        gte(serpRankings.date, sinceDate),
      ),
    )
    .orderBy(serpRankings.date);
}

/**
 * Every measured day on/after `sinceDate` for a fixed set of technical
 * units, newest first. Consumed by `listTrackedKeywordDtos` (reduced in JS
 * to the latest two days per unit) and by `latestSerpItemsByKeyword` in
 * server/services/serp/competitors.ts (reduced to the single latest day per
 * unit) -- both callers only ever need the most recent measurement or two,
 * and reduce to that in JS.
 *
 * `sinceDate` is a mandatory lower bound, not optional: this file's header
 * claims every method here stays bounded, and until this one had a bound it
 * Append-scanned every chunk `serp_rankings` has ever had for these
 * technical units just to return the newest one or two rows -- the same
 * out-of-memory shape documented elsewhere in this codebase. Callers pass a
 * bound produced by `subtractDaysIso`; the slowest SERP fetch cadence
 * ("low") is 30 days (see shared/utils/serp-fetch-frequency.ts), so a
 * 90-day caller-side window comfortably contains at least one, usually two,
 * measured days for any active tracked keyword. A technical unit with no
 * measurement in 90 days is stale regardless -- its keywords are treated as
 * having no ranking data, same as an empty result today. Returns `[]`
 * without querying when `serpKeywordIds` is empty.
 */
export async function listBySerpKeywordIds(
  serpKeywordIds: number[],
  sinceDate: string,
): Promise<SerpRankingRow[]> {
  if (serpKeywordIds.length === 0) return [];
  return db
    .select()
    .from(serpRankings)
    .where(
      and(
        inArray(serpRankings.serpKeywordId, serpKeywordIds),
        gte(serpRankings.date, sinceDate),
      ),
    )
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
