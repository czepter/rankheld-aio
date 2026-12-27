import {
  and,
  asc,
  desc,
  eq,
  gt,
  gte,
  inArray,
  isNotNull,
  lt,
  lte,
  or,
  sql,
} from "drizzle-orm";

import { db } from "#server/db";
import { serpRankings } from "#server/db/schema.postgres";
import * as serpOwnPositionRepo from "#server/repositories/serp-own-position.repo";
import { visibleTo } from "#server/repositories/serp-day-withheld.repo";
import { cutToViewer } from "#server/repositories/serp-viewer";
import { subtractDaysIso } from "#server/utils/date-window";

export type SerpRankingRow = typeof serpRankings.$inferSelect;

/** `db` or a `db.transaction(...)` handle — anything queryable. */
export type Executor = Omit<typeof db, "$client">;

export type UpsertRankingInput = {
  serpKeywordId: number;
  date: string;
  items: unknown;
  features: string[];
  featureItems: unknown;
  aiOverviewSections: unknown;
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
export async function upsertRanking(
  row: UpsertRankingInput,
  executor: Executor = db,
): Promise<void> {
  await executor
    .insert(serpRankings)
    .values(row)
    .onConflictDoUpdate({
      target: [serpRankings.serpKeywordId, serpRankings.date],
      set: {
        items: row.items,
        features: row.features,
        featureItems: row.featureItems,
        aiOverviewSections: row.aiOverviewSections,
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
  aiOverviewSections: unknown;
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
  /** Write only while the row still belongs to the copy that was parsed. */
  parsedFrom?: { rawStorageKey: string },
  /**
   * The own positions of the new items, one per domain tracking the unit.
   * Written in the same transaction, and only when the row was updated.
   */
  ownPositions?: readonly serpOwnPositionRepo.NewOwnPosition[],
): Promise<void> {
  await db.transaction(async (tx) => {
    const updated = await tx
      .update(serpRankings)
      .set({
        items: row.items,
        features: row.features,
        featureItems: row.featureItems,
        aiOverviewSections: row.aiOverviewSections,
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
          parsedFrom
            ? eq(serpRankings.rawStorageKey, parsedFrom.rawStorageKey)
            : undefined,
        ),
      )
      .returning({ date: serpRankings.date });
    if (updated.length > 0 && ownPositions) {
      await serpOwnPositionRepo.upsertMany(ownPositions, tx);
    }
  });
}

/**
 * Which crawl owns the `(serpKeywordId, date)` row and where its raw copy
 * lives. The goto repair compares `providerTaskId` before overwriting.
 */
export async function findProviderRefs(
  serpKeywordId: number,
  date: string,
): Promise<{
  providerTaskId: string | null;
  rawStorageKey: string | null;
} | null> {
  const rows = await db
    .select({
      providerTaskId: serpRankings.providerTaskId,
      rawStorageKey: serpRankings.rawStorageKey,
    })
    .from(serpRankings)
    .where(
      and(
        eq(serpRankings.serpKeywordId, serpKeywordId),
        eq(serpRankings.date, date),
      ),
    )
    .limit(1);

  return rows[0] ?? null;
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
  visibleToProject?: number,
): Promise<SerpRankingRow | undefined> {
  const rows = await db
    .select()
    .from(serpRankings)
    .where(
      and(
        eq(serpRankings.serpKeywordId, serpKeywordId),
        visibleTo(
          visibleToProject,
          serpRankings.serpKeywordId,
          serpRankings.date,
        ),
      ),
    )
    .orderBy(desc(serpRankings.date))
    .limit(1);

  return (await cutToViewer(visibleToProject, rows))[0];
}

/**
 * The newest `limit` measured days strictly before `date`, newest first, within
 * the 90-day lookback (an unbounded `date <` scan touches every chunk).
 * Consumed by the SERP import's miss recheck.
 */
export async function listRecentBefore(
  serpKeywordId: number,
  date: string,
  limit: number,
): Promise<SerpRankingRow[]> {
  return db
    .select()
    .from(serpRankings)
    .where(
      and(
        eq(serpRankings.serpKeywordId, serpKeywordId),
        lt(serpRankings.date, date),
        gte(
          serpRankings.date,
          subtractDaysIso(date, RECENT_RANKINGS_LOOKBACK_DAYS),
        ),
      ),
    )
    .orderBy(desc(serpRankings.date))
    .limit(limit);
}

/** Most recent `limit` measured days for a technical unit, newest first. Consumed by `getTrackedKeywordDetail`. */
export async function listRecentBySerpKeywordId(
  serpKeywordId: number,
  limit: number,
  visibleToProject?: number,
): Promise<SerpRankingRow[]> {
  const rows = await db
    .select()
    .from(serpRankings)
    .where(
      and(
        eq(serpRankings.serpKeywordId, serpKeywordId),
        visibleTo(
          visibleToProject,
          serpRankings.serpKeywordId,
          serpRankings.date,
        ),
      ),
    )
    .orderBy(desc(serpRankings.date))
    .limit(limit);
  return cutToViewer(visibleToProject, rows);
}

/** Measured days for a technical unit on/after `sinceDate`, oldest first. Consumed by `getTrackedKeywordHistory`. */
export async function listBySerpKeywordIdSinceDate(
  serpKeywordId: number,
  sinceDate: string,
  visibleToProject?: number,
): Promise<SerpRankingRow[]> {
  const rows = await db
    .select()
    .from(serpRankings)
    .where(
      and(
        visibleTo(
          visibleToProject,
          serpRankings.serpKeywordId,
          serpRankings.date,
        ),
        eq(serpRankings.serpKeywordId, serpKeywordId),
        gte(serpRankings.date, sinceDate),
      ),
    )
    .orderBy(serpRankings.date);
  return cutToViewer(visibleToProject, rows);
}

/**
 * Same as listBySerpKeywordIdSinceDate but bounded on both sides — needed
 * for a comparison window (ends before "today") and for a custom date range
 * that doesn't end today. Consumed by page-comparison and tests.
 */
export async function listBySerpKeywordIdInRange(
  serpKeywordId: number,
  startDate: string,
  endDate: string,
  visibleToProject?: number,
): Promise<SerpRankingRow[]> {
  const rows = await db
    .select()
    .from(serpRankings)
    .where(
      and(
        visibleTo(
          visibleToProject,
          serpRankings.serpKeywordId,
          serpRankings.date,
        ),
        eq(serpRankings.serpKeywordId, serpKeywordId),
        gte(serpRankings.date, startDate),
        lte(serpRankings.date, endDate),
      ),
    )
    .orderBy(serpRankings.date);
  return cutToViewer(visibleToProject, rows);
}

export type HistoryRankingRow = {
  serpKeywordId: number;
  date: string;
  items: unknown;
  features: string[];
  featureItems: unknown;
  resultCount: number;
  seResultsCount: number | null;
};

/**
 * Narrow date-range read for `getTrackedKeywordHistory`: keeps organic `items`
 * (required unconditionally for `serpMovement` via `computeSerpMovement` as
 * well as tracked-competitor positions) plus `features`, `featureItems`, and
 * coverage counts, while dropping `aiOverviewSections` JSONB and the other 9
 * unused metadata columns. Preserves `visibleTo` in `WHERE` and `cutToViewer`
 * on the returned rows.
 */
export async function listHistoryBySerpKeywordIdInRange(
  serpKeywordId: number,
  startDate: string,
  endDate: string,
  visibleToProject?: number,
): Promise<HistoryRankingRow[]> {
  const rows = await db
    .select({
      serpKeywordId: serpRankings.serpKeywordId,
      date: serpRankings.date,
      items: serpRankings.items,
      features: serpRankings.features,
      featureItems: serpRankings.featureItems,
      resultCount: serpRankings.resultCount,
      seResultsCount: serpRankings.seResultsCount,
    })
    .from(serpRankings)
    .where(
      and(
        visibleTo(
          visibleToProject,
          serpRankings.serpKeywordId,
          serpRankings.date,
        ),
        eq(serpRankings.serpKeywordId, serpKeywordId),
        gte(serpRankings.date, startDate),
        lte(serpRankings.date, endDate),
      ),
    )
    .orderBy(serpRankings.date);
  return cutToViewer(visibleToProject, rows);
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
  visibleToProject?: number,
): Promise<SerpRankingRow[]> {
  if (serpKeywordIds.length === 0) return [];
  const rows = await db
    .select()
    .from(serpRankings)
    .where(
      and(
        visibleTo(
          visibleToProject,
          serpRankings.serpKeywordId,
          serpRankings.date,
        ),
        inArray(serpRankings.serpKeywordId, serpKeywordIds),
        gte(serpRankings.date, sinceDate),
      ),
    )
    .orderBy(desc(serpRankings.date));
  return cutToViewer(visibleToProject, rows);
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
  visibleToProject?: number,
): Promise<DateItemsRow[]> {
  if (serpKeywordIds.length === 0) return [];
  const rows = await db
    .select({ date: serpRankings.date, items: serpRankings.items })
    .from(serpRankings)
    .where(
      and(
        visibleTo(
          visibleToProject,
          serpRankings.serpKeywordId,
          serpRankings.date,
        ),
        inArray(serpRankings.serpKeywordId, serpKeywordIds),
        gte(serpRankings.date, sinceDate),
      ),
    )
    .orderBy(serpRankings.date);
  return cutToViewer(visibleToProject, rows);
}

export type DateItemsWithKeywordRow = {
  serpKeywordId: number;
  date: string;
  items: unknown;
  /** Says whether a short list was the end of the results (RANKH-115). */
  seResultsCount: number | null;
};

/**
 * Single newest visible measured day per technical unit on/after `sinceDate`,
 * projecting only the organic `items` and `seResultsCount` needed for
 * competitor summaries and coverage checks (dropping `featureItems`,
 * `aiOverviewSections`, `features`, `itemTypes`, `refinementChips`, and
 * provider metadata).
 *
 * Uses `DISTINCT ON (serp_keyword_id)` ordered `(serp_keyword_id, date DESC)`
 * to hit `serp_rankings_keyword_date_idx`. `visibleTo` runs in `WHERE` before
 * `DISTINCT ON`, so a spend-withheld newest day falls back to the newest
 * visible day rather than hiding the unit. Returns `[]` without querying when
 * `serpKeywordIds` is empty.
 */
export async function listLatestItemsBySerpKeywordIds(
  serpKeywordIds: number[],
  sinceDate: string,
  visibleToProject?: number,
): Promise<DateItemsWithKeywordRow[]> {
  if (serpKeywordIds.length === 0) return [];
  const rows = await db
    .selectDistinctOn([serpRankings.serpKeywordId], {
      serpKeywordId: serpRankings.serpKeywordId,
      date: serpRankings.date,
      items: serpRankings.items,
      seResultsCount: serpRankings.seResultsCount,
    })
    .from(serpRankings)
    .where(
      and(
        visibleTo(
          visibleToProject,
          serpRankings.serpKeywordId,
          serpRankings.date,
        ),
        inArray(serpRankings.serpKeywordId, serpKeywordIds),
        gte(serpRankings.date, sinceDate),
      ),
    )
    .orderBy(serpRankings.serpKeywordId, desc(serpRankings.date));
  return cutToViewer(visibleToProject, rows);
}

export type DateFeatureItemsRow = {
  date: string;
  featureItems: unknown;
};

/**
 * Non-empty `feature_items` arrays across recent measured days on/after
 * `sinceDate`, newest first, without loading the much larger organic `items`
 * or `ai_overview_sections` JSONB columns. Consumed by `latestCompareSitesName`,
 * which scans earlier days when the newest SERP lacks a `compare_sites` block
 * (so this deliberately does not use `DISTINCT ON`). `serp-viewer.ts` never
 * cuts `featureItems`, so no viewer cut is applied. Returns `[]` without
 * querying when `serpKeywordIds` is empty.
 */
export async function listRecentFeatureItemsBySerpKeywordIds(
  serpKeywordIds: number[],
  sinceDate: string,
  visibleToProject?: number,
): Promise<DateFeatureItemsRow[]> {
  if (serpKeywordIds.length === 0) return [];
  return db
    .select({
      date: serpRankings.date,
      featureItems: serpRankings.featureItems,
    })
    .from(serpRankings)
    .where(
      and(
        visibleTo(
          visibleToProject,
          serpRankings.serpKeywordId,
          serpRankings.date,
        ),
        inArray(serpRankings.serpKeywordId, serpKeywordIds),
        gte(serpRankings.date, sinceDate),
        isNotNull(serpRankings.featureItems),
        sql`case when jsonb_typeof(${serpRankings.featureItems}) = 'array' then jsonb_array_length(${serpRankings.featureItems}) > 0 else false end`,
      ),
    )
    .orderBy(desc(serpRankings.date));
}

/**
 * Same shape as listDateItemsBySerpKeywordIdsSinceDate but bounded on BOTH
 * sides (needed for a comparison window, which ends before "today") and
 * keyed with serpKeywordId so callers can aggregate per-keyword within the
 * window (avgPosition/visibility over a period, not just "the latest day").
 * Consumed by getProjectSerpWindowSummary.
 */
export async function listDateItemsBySerpKeywordIdsInRange(
  serpKeywordIds: number[],
  startDate: string,
  endDate: string,
  visibleToProject?: number,
): Promise<DateItemsWithKeywordRow[]> {
  if (serpKeywordIds.length === 0) return [];
  const rows = await db
    .select({
      serpKeywordId: serpRankings.serpKeywordId,
      date: serpRankings.date,
      items: serpRankings.items,
      seResultsCount: serpRankings.seResultsCount,
    })
    .from(serpRankings)
    .where(
      and(
        visibleTo(
          visibleToProject,
          serpRankings.serpKeywordId,
          serpRankings.date,
        ),
        inArray(serpRankings.serpKeywordId, serpKeywordIds),
        gte(serpRankings.date, startDate),
        lte(serpRankings.date, endDate),
      ),
    )
    .orderBy(serpRankings.date);
  return cutToViewer(visibleToProject, rows);
}

/**
 * listDateItemsBySerpKeywordIdsInRange plus the `features` flags. Consumed by
 * the latest-day breakdown for units that were not measured on that day.
 */
export async function listDateItemsAndFeaturesBySerpKeywordIdsInRange(
  serpKeywordIds: number[],
  startDate: string,
  endDate: string,
  visibleToProject?: number,
): Promise<(DateItemsWithKeywordRow & { features: string[] })[]> {
  if (serpKeywordIds.length === 0) return [];
  const rows = await db
    .select({
      serpKeywordId: serpRankings.serpKeywordId,
      date: serpRankings.date,
      items: serpRankings.items,
      seResultsCount: serpRankings.seResultsCount,
      features: serpRankings.features,
    })
    .from(serpRankings)
    .where(
      and(
        visibleTo(
          visibleToProject,
          serpRankings.serpKeywordId,
          serpRankings.date,
        ),
        inArray(serpRankings.serpKeywordId, serpKeywordIds),
        gte(serpRankings.date, startDate),
        lte(serpRankings.date, endDate),
      ),
    )
    .orderBy(serpRankings.date);
  return cutToViewer(visibleToProject, rows);
}

export type DateItemsFeatureItemsRow = DateItemsWithKeywordRow & {
  featureItems: unknown;
};

/**
 * listDateItemsBySerpKeywordIdsInRange plus `featureItems`, kept separate so
 * the callers that only read organic items do not load the feature blocks.
 * Consumed by the competitor board and detail for their current window.
 */
export async function listDateItemsAndFeatureItemsBySerpKeywordIdsInRange(
  serpKeywordIds: number[],
  startDate: string,
  endDate: string,
  visibleToProject?: number,
): Promise<DateItemsFeatureItemsRow[]> {
  if (serpKeywordIds.length === 0) return [];
  const rows = await db
    .select({
      serpKeywordId: serpRankings.serpKeywordId,
      date: serpRankings.date,
      items: serpRankings.items,
      seResultsCount: serpRankings.seResultsCount,
      featureItems: serpRankings.featureItems,
    })
    .from(serpRankings)
    .where(
      and(
        visibleTo(
          visibleToProject,
          serpRankings.serpKeywordId,
          serpRankings.date,
        ),
        inArray(serpRankings.serpKeywordId, serpKeywordIds),
        gte(serpRankings.date, startDate),
        lte(serpRankings.date, endDate),
      ),
    )
    .orderBy(serpRankings.date);
  return cutToViewer(visibleToProject, rows);
}

/**
 * Block flags and their entries per measured day, oldest first. Consumed by
 * the block presence overview, which has no use for the organic items.
 */
export async function listDateBlocksBySerpKeywordIdsInRange(
  serpKeywordIds: number[],
  startDate: string,
  endDate: string,
  visibleToProject?: number,
) {
  if (serpKeywordIds.length === 0) return [];
  return db
    .select({
      serpKeywordId: serpRankings.serpKeywordId,
      date: serpRankings.date,
      features: serpRankings.features,
      featureItems: serpRankings.featureItems,
    })
    .from(serpRankings)
    .where(
      and(
        visibleTo(
          visibleToProject,
          serpRankings.serpKeywordId,
          serpRankings.date,
        ),
        inArray(serpRankings.serpKeywordId, serpKeywordIds),
        gte(serpRankings.date, startDate),
        lte(serpRankings.date, endDate),
      ),
    )
    .orderBy(serpRankings.date);
}

/**
 * Only the feature items of each measured day in `[startDate, endDate]`,
 * oldest first. Consumed by the MCP PAA research list, which has no use for
 * the much larger organic `items` payload.
 */
export async function listFeatureItemsBySerpKeywordIdsInRange(
  serpKeywordIds: number[],
  startDate: string,
  endDate: string,
  visibleToProject?: number,
) {
  if (serpKeywordIds.length === 0) return [];
  return db
    .select({
      serpKeywordId: serpRankings.serpKeywordId,
      date: serpRankings.date,
      featureItems: serpRankings.featureItems,
    })
    .from(serpRankings)
    .where(
      and(
        visibleTo(
          visibleToProject,
          serpRankings.serpKeywordId,
          serpRankings.date,
        ),
        inArray(serpRankings.serpKeywordId, serpKeywordIds),
        gte(serpRankings.date, startDate),
        lte(serpRankings.date, endDate),
      ),
    )
    .orderBy(serpRankings.date);
}

export type LatestDayRankingRow = {
  serpKeywordId: number;
  items: unknown;
  features: string[];
};

/**
 * Everything measured on the newest day that has any measurement inside
 * `[startDate, endDate]`, for a fixed set of technical units. Two bounded
 * queries: one for the day, one for that day's rows — never a scan back
 * through the whole history. Returns `{ measuredOn: null, rows: [] }` when
 * the window holds no measurement at all.
 *
 * Backs the SERP dashboard's rank distribution and SERP-feature counts,
 * which are "as of the latest measured day" rather than window aggregates.
 */
export async function listLatestDayBySerpKeywordIds(
  serpKeywordIds: number[],
  startDate: string,
  endDate: string,
  visibleToProject?: number,
): Promise<{ measuredOn: string | null; rows: LatestDayRankingRow[] }> {
  if (serpKeywordIds.length === 0) return { measuredOn: null, rows: [] };

  const [latest] = await db
    .select({ date: serpRankings.date })
    .from(serpRankings)
    .where(
      and(
        visibleTo(
          visibleToProject,
          serpRankings.serpKeywordId,
          serpRankings.date,
        ),
        inArray(serpRankings.serpKeywordId, serpKeywordIds),
        gte(serpRankings.date, startDate),
        lte(serpRankings.date, endDate),
      ),
    )
    .orderBy(desc(serpRankings.date))
    .limit(1);

  if (!latest?.date) return { measuredOn: null, rows: [] };

  const rows = await db
    .select({
      serpKeywordId: serpRankings.serpKeywordId,
      items: serpRankings.items,
      features: serpRankings.features,
    })
    .from(serpRankings)
    .where(
      and(
        visibleTo(
          visibleToProject,
          serpRankings.serpKeywordId,
          serpRankings.date,
        ),
        inArray(serpRankings.serpKeywordId, serpKeywordIds),
        eq(serpRankings.date, latest.date),
      ),
    );

  return {
    measuredOn: latest.date,
    rows: await cutToViewer(visibleToProject, rows),
  };
}

export type RawStorageKeyRow = {
  serpKeywordId: number;
  date: string;
  rawStorageKey: string;
};

/**
 * Keyset-paginated sweep of every `serp_rankings` row with a raw payload on
 * disk, ordered `(serpKeywordId, date)` ascending. Backs the one-time
 * `scripts/serp-reprocess-raw.ts` backfill (server/services/serp/reprocess.ts)
 * — not a request-path query, so an eventual full-table sweep is the intended
 * behaviour, not the unbounded-scan pattern the rest of this file's date
 * bounds guard against. `cursor: null` starts from the beginning; pass the
 * last row's `(serpKeywordId, date)` back in to continue. `rawStorageKey` is
 * always non-null in the return type since the WHERE clause requires it, but
 * the underlying jsonb/text column is nullable so the SQL filter is what
 * actually enforces that, not the type.
 */
export async function listWithRawStorageKeyAfter(
  cursor: { serpKeywordId: number; date: string } | null,
  limit: number,
  sinceDate?: string,
): Promise<RawStorageKeyRow[]> {
  const rows = await db
    .select({
      serpKeywordId: serpRankings.serpKeywordId,
      date: serpRankings.date,
      rawStorageKey: serpRankings.rawStorageKey,
    })
    .from(serpRankings)
    .where(
      and(
        isNotNull(serpRankings.rawStorageKey),
        sinceDate ? gte(serpRankings.date, sinceDate) : undefined,
        cursor
          ? or(
              gt(serpRankings.serpKeywordId, cursor.serpKeywordId),
              and(
                eq(serpRankings.serpKeywordId, cursor.serpKeywordId),
                gt(serpRankings.date, cursor.date),
              ),
            )
          : undefined,
      ),
    )
    .orderBy(asc(serpRankings.serpKeywordId), asc(serpRankings.date))
    .limit(limit);

  return rows
    .filter(
      (r): r is typeof r & { rawStorageKey: string } =>
        r.rawStorageKey !== null,
    )
    .map((r) => ({
      serpKeywordId: r.serpKeywordId,
      date: r.date,
      rawStorageKey: r.rawStorageKey,
    }));
}

/**
 * Which `(unit, date)` pairs have a stored ranking row in `[from, to]`, without
 * the `items` payload. Lets the measurement diagnostics tell "measured before
 * diagnostics existed" from "no row at all" without loading the top-100.
 */
export async function listUnitDatesInRange(
  serpKeywordIds: number[],
  from: string,
  to: string,
): Promise<{ serpKeywordId: number; date: string }[]> {
  if (serpKeywordIds.length === 0) return [];
  return db
    .select({
      serpKeywordId: serpRankings.serpKeywordId,
      date: serpRankings.date,
    })
    .from(serpRankings)
    .where(
      and(
        inArray(serpRankings.serpKeywordId, serpKeywordIds),
        gte(serpRankings.date, from),
        lte(serpRankings.date, to),
      ),
    )
    .orderBy(serpRankings.date);
}

export type UnitDate = { serpKeywordId: number; date: string };

/** Pairs per query; each pair is two parameters. */
const UNIT_DATE_CHUNK = 200;

/**
 * The stored items of exactly these (unit, day) rows. For the few days a
 * reader needs more than the own position of (competitors) or cannot find it
 * for yet (not computed). Withheld days are the caller's business: it names days
 * it already saw. The depth cut is not: a project read passes its project.
 * Returns `[]` without querying for no pairs.
 */
export async function listItemsByUnitDates(
  pairs: readonly UnitDate[],
  visibleToProject?: number,
): Promise<DateItemsWithKeywordRow[]> {
  const found: DateItemsWithKeywordRow[] = [];
  for (let start = 0; start < pairs.length; start += UNIT_DATE_CHUNK) {
    const values = sql.join(
      pairs
        .slice(start, start + UNIT_DATE_CHUNK)
        .map((pair) => sql`(${pair.serpKeywordId}::int, ${pair.date}::date)`),
      sql`, `,
    );
    const rows = await db
      .select({
        serpKeywordId: serpRankings.serpKeywordId,
        date: serpRankings.date,
        items: serpRankings.items,
        seResultsCount: serpRankings.seResultsCount,
      })
      .from(serpRankings)
      .where(
        sql`(${serpRankings.serpKeywordId}, ${serpRankings.date}) IN (${values})`,
      );
    found.push(...rows);
  }
  return cutToViewer(visibleToProject, found);
}
