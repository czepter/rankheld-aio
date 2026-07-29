import {
  and,
  asc,
  desc,
  eq,
  gte,
  inArray,
  isNull,
  lt,
  lte,
  or,
  sql,
} from "drizzle-orm";

import { db } from "#server/db";
import type { LinkWindow } from "#server/repositories/gsc-daily-page.repo";
import {
  gscDailyQuery,
  gscDailyQueryCountry,
  gscDailyQueryPage,
} from "#server/db/schema.postgres";

/**
 * Upsert helpers below are moved verbatim from the identical
 * `db.insert(...).onConflictDoUpdate(...)` blocks duplicated across
 * server/workers/processors/gsc-incremental.ts (unchunked, one call per GSC
 * API page) and gsc-backfill.ts (one call per `chunkRowsForInsert` chunk —
 * see server/services/gsc/level-upsert.ts, which both processors now share).
 */

export type DailyQueryUpsertRow = typeof gscDailyQuery.$inferInsert;
export type DailyQueryCountryUpsertRow =
  typeof gscDailyQueryCountry.$inferInsert;
export type DailyQueryPageUpsertRow = typeof gscDailyQueryPage.$inferInsert;

export async function upsertDailyQueryRows(
  rows: DailyQueryUpsertRow[],
): Promise<void> {
  if (rows.length === 0) return;
  await db
    .insert(gscDailyQuery)
    .values(rows)
    .onConflictDoUpdate({
      target: [
        gscDailyQuery.projectGscPropertyId,
        gscDailyQuery.date,
        gscDailyQuery.query,
      ],
      set: {
        clicks: sql.raw(`EXCLUDED.clicks`),
        impressions: sql.raw(`EXCLUDED.impressions`),
        ctr: sql.raw(`EXCLUDED.ctr`),
        position: sql.raw(`EXCLUDED.position`),
      },
    })
    .execute();
}

export async function upsertDailyQueryCountryRows(
  rows: DailyQueryCountryUpsertRow[],
): Promise<void> {
  if (rows.length === 0) return;
  await db
    .insert(gscDailyQueryCountry)
    .values(rows)
    .onConflictDoUpdate({
      target: [
        gscDailyQueryCountry.projectGscPropertyId,
        gscDailyQueryCountry.date,
        gscDailyQueryCountry.query,
        gscDailyQueryCountry.country,
      ],
      set: {
        clicks: sql.raw(`EXCLUDED.clicks`),
        impressions: sql.raw(`EXCLUDED.impressions`),
        ctr: sql.raw(`EXCLUDED.ctr`),
        position: sql.raw(`EXCLUDED.position`),
      },
    })
    .execute();
}

export async function upsertDailyQueryPageRows(
  rows: DailyQueryPageUpsertRow[],
): Promise<void> {
  if (rows.length === 0) return;
  await db
    .insert(gscDailyQueryPage)
    .values(rows)
    .onConflictDoUpdate({
      target: [
        gscDailyQueryPage.projectGscPropertyId,
        gscDailyQueryPage.date,
        gscDailyQueryPage.query,
        gscDailyQueryPage.pageUrl,
      ],
      set: {
        clicks: sql.raw(`EXCLUDED.clicks`),
        impressions: sql.raw(`EXCLUDED.impressions`),
        ctr: sql.raw(`EXCLUDED.ctr`),
        position: sql.raw(`EXCLUDED.position`),
      },
    })
    .execute();
}

/**
 * ADDITIVE (sub-project 5, workers-onto-service-layer): backfills `pageId`
 * onto every `gsc_daily_query_page` row for a property+url once the
 * corresponding `pages` row exists. Moved verbatim from the identical
 * `db.update(gscDailyQueryPage).set({ pageId }).where(...)` call in
 * server/workers/processors/page-discovery.ts.
 */
export async function linkPageId(
  projectGscPropertyId: number,
  pageUrl: string,
  pageId: number,
): Promise<void> {
  await db
    .update(gscDailyQueryPage)
    .set({ pageId })
    .where(
      and(
        eq(gscDailyQueryPage.projectGscPropertyId, projectGscPropertyId),
        eq(gscDailyQueryPage.pageUrl, pageUrl),
      ),
    )
    .execute();
}

/**
 * Batched form of `linkPageId`: one UPDATE for an entire page-discovery run
 * instead of one per URL — see the identical rationale on
 * `linkPageIdBatch` in gsc-daily-page.repo.ts, which this mirrors.
 */
export async function linkPageIdBatch(
  projectGscPropertyId: number,
  urlToPageId: ReadonlyMap<string, number>,
  window: LinkWindow,
): Promise<void> {
  if (urlToPageId.size === 0) return;
  const entries = [...urlToPageId.entries()];
  const urls = entries.map(([url]) => url);
  const cases = entries.map(([url, pageId]) => sql`WHEN ${url} THEN ${pageId}`);

  await db
    .update(gscDailyQueryPage)
    .set({
      pageId: sql`(CASE ${gscDailyQueryPage.pageUrl} ${sql.join(cases, sql` `)} END)::integer`,
    })
    .where(
      and(
        eq(gscDailyQueryPage.projectGscPropertyId, projectGscPropertyId),
        inArray(gscDailyQueryPage.pageUrl, urls),
        gte(gscDailyQueryPage.date, window.startDate),
        lte(gscDailyQueryPage.date, window.endDate),
        isNull(gscDailyQueryPage.pageId),
      ),
    )
    .execute();
}

/**
 * Earliest `gsc_daily_query_page` date for a property, or null when it has no
 * rows. Lower bound for the windowed page-id backfill — see `LinkWindow` in
 * gsc-daily-page.repo.ts.
 */
export async function earliestPageDateByPropertyId(
  projectGscPropertyId: number,
): Promise<string | null> {
  const [row] = await db
    .select({ date: gscDailyQueryPage.date })
    .from(gscDailyQueryPage)
    .where(eq(gscDailyQueryPage.projectGscPropertyId, projectGscPropertyId))
    .orderBy(asc(gscDailyQueryPage.date))
    .limit(1);

  return row?.date ?? null;
}

/**
 * Every method here is bounded by a mandatory `startDate`/`endDate` SQL
 * range. `gsc_daily_query`, `gsc_daily_query_country` and
 * `gsc_daily_query_page` are TimescaleDB hypertables chunked by `date`;
 * filtering in JS instead of SQL forces an Append-scan across every chunk
 * and transiently fails with `53200 out_of_memory`. See
 * server/repositories/gsc-daily.repo.ts for the same rationale on `gsc_daily`.
 */

export type DailyQueryRow = typeof gscDailyQuery.$inferSelect;

/**
 * Every raw `gsc_daily_query` row (one per property/date/query) in the given
 * date range — the caller aggregates in JS. Consumed by the MCP
 * `rankheld_analyze_performance` tool (server/services/performance/mcp-analyze.ts),
 * which needs the row-level `ctr`/`position` values rather than a SQL-side
 * aggregate.
 */
export async function listByDateRange(
  propertyIds: number[],
  startDate: string,
  endDate: string,
): Promise<DailyQueryRow[]> {
  if (propertyIds.length === 0) return [];

  return db
    .select()
    .from(gscDailyQuery)
    .where(
      and(
        inArray(gscDailyQuery.projectGscPropertyId, propertyIds),
        gte(gscDailyQuery.date, startDate),
        lte(gscDailyQuery.date, endDate),
      ),
    );
}

export type AggregatedQueryRow = {
  query: string;
  clicks: unknown;
  impressions: unknown;
  position: unknown;
  recentPosition: unknown;
  previousPosition: unknown;
};

/**
 * Per-query totals (clicks, impressions, weighted-average position, plus a
 * recent/previous weighted-average position split around `recentSince`/
 * `previousSince`) over `gsc_daily_query` (`country === "all"`) or
 * `gsc_daily_query_country`. Ordered by clicks descending, capped at 500 —
 * consumed by server/api/projects/[cuid]/queries.get.ts.
 */
export async function aggregatedQueriesByDateRange(
  propertyIds: number[],
  startDate: string,
  endDate: string,
  country: string,
  recentSince: string,
  previousSince: string,
): Promise<AggregatedQueryRow[]> {
  if (propertyIds.length === 0) return [];

  if (country === "all") {
    return (await db
      .select({
        query: sql`${gscDailyQuery.query}`,
        clicks: sql`SUM(${gscDailyQuery.clicks})`,
        impressions: sql`SUM(${gscDailyQuery.impressions})`,
        position: sql`
          SUM(${gscDailyQuery.position} * CASE WHEN ${gscDailyQuery.impressions} > 0 THEN ${gscDailyQuery.impressions} ELSE 1 END) * 1.0 /
          NULLIF(SUM(CASE WHEN ${gscDailyQuery.impressions} > 0 THEN ${gscDailyQuery.impressions} ELSE 1 END), 0)
        `,
        recentPosition: sql`
          SUM(CASE WHEN ${gscDailyQuery.date} >= ${recentSince} THEN ${gscDailyQuery.position} * CASE WHEN ${gscDailyQuery.impressions} > 0 THEN ${gscDailyQuery.impressions} ELSE 1 END ELSE 0 END) * 1.0 /
          NULLIF(SUM(CASE WHEN ${gscDailyQuery.date} >= ${recentSince} THEN CASE WHEN ${gscDailyQuery.impressions} > 0 THEN ${gscDailyQuery.impressions} ELSE 1 END ELSE 0 END), 0)
        `,
        previousPosition: sql`
          SUM(CASE WHEN ${gscDailyQuery.date} >= ${previousSince} AND ${gscDailyQuery.date} < ${recentSince} THEN ${gscDailyQuery.position} * CASE WHEN ${gscDailyQuery.impressions} > 0 THEN ${gscDailyQuery.impressions} ELSE 1 END ELSE 0 END) * 1.0 /
          NULLIF(SUM(CASE WHEN ${gscDailyQuery.date} >= ${previousSince} AND ${gscDailyQuery.date} < ${recentSince} THEN CASE WHEN ${gscDailyQuery.impressions} > 0 THEN ${gscDailyQuery.impressions} ELSE 1 END ELSE 0 END), 0)
        `,
      })
      .from(gscDailyQuery)
      .where(
        and(
          inArray(gscDailyQuery.projectGscPropertyId, propertyIds),
          gte(gscDailyQuery.date, startDate),
          lte(gscDailyQuery.date, endDate),
        ),
      )
      .groupBy(sql`${gscDailyQuery.query}`)
      .orderBy(desc(sql`SUM(${gscDailyQuery.clicks})`))
      .limit(500)
      .execute()) as AggregatedQueryRow[];
  }

  return (await db
    .select({
      query: sql`${gscDailyQueryCountry.query}`,
      clicks: sql`SUM(${gscDailyQueryCountry.clicks})`,
      impressions: sql`SUM(${gscDailyQueryCountry.impressions})`,
      position: sql`
        SUM(${gscDailyQueryCountry.position} * CASE WHEN ${gscDailyQueryCountry.impressions} > 0 THEN ${gscDailyQueryCountry.impressions} ELSE 1 END) * 1.0 /
        NULLIF(SUM(CASE WHEN ${gscDailyQueryCountry.impressions} > 0 THEN ${gscDailyQueryCountry.impressions} ELSE 1 END), 0)
      `,
      recentPosition: sql`
        SUM(CASE WHEN ${gscDailyQueryCountry.date} >= ${recentSince} THEN ${gscDailyQueryCountry.position} * CASE WHEN ${gscDailyQueryCountry.impressions} > 0 THEN ${gscDailyQueryCountry.impressions} ELSE 1 END ELSE 0 END) * 1.0 /
        NULLIF(SUM(CASE WHEN ${gscDailyQueryCountry.date} >= ${recentSince} THEN CASE WHEN ${gscDailyQueryCountry.impressions} > 0 THEN ${gscDailyQueryCountry.impressions} ELSE 1 END ELSE 0 END), 0)
      `,
      previousPosition: sql`
        SUM(CASE WHEN ${gscDailyQueryCountry.date} >= ${previousSince} AND ${gscDailyQueryCountry.date} < ${recentSince} THEN ${gscDailyQueryCountry.position} * CASE WHEN ${gscDailyQueryCountry.impressions} > 0 THEN ${gscDailyQueryCountry.impressions} ELSE 1 END ELSE 0 END) * 1.0 /
        NULLIF(SUM(CASE WHEN ${gscDailyQueryCountry.date} >= ${previousSince} AND ${gscDailyQueryCountry.date} < ${recentSince} THEN CASE WHEN ${gscDailyQueryCountry.impressions} > 0 THEN ${gscDailyQueryCountry.impressions} ELSE 1 END ELSE 0 END), 0)
      `,
    })
    .from(gscDailyQueryCountry)
    .where(
      and(
        inArray(gscDailyQueryCountry.projectGscPropertyId, propertyIds),
        gte(gscDailyQueryCountry.date, startDate),
        lte(gscDailyQueryCountry.date, endDate),
        eq(gscDailyQueryCountry.country, country),
      ),
    )
    .groupBy(sql`${gscDailyQueryCountry.query}`)
    .orderBy(desc(sql`SUM(${gscDailyQueryCountry.clicks})`))
    .limit(500)
    .execute()) as AggregatedQueryRow[];
}

export type AggregatedQueryPageRow = {
  query: string;
  pageId: number | null;
  pageUrl: string;
  clicks: unknown;
  impressions: unknown;
  position: unknown;
};

/**
 * Per-(query, page) totals from `gsc_daily_query_page` for a fixed set of
 * query texts — the "which pages rank for this query" rows consumed by
 * server/api/projects/[cuid]/queries.get.ts. Returns `[]` without querying
 * when `queryTexts` is empty (there is nothing to join against).
 */
export async function aggregatedQueryPagesByQueries(
  propertyIds: number[],
  startDate: string,
  endDate: string,
  queryTexts: string[],
): Promise<AggregatedQueryPageRow[]> {
  if (propertyIds.length === 0 || queryTexts.length === 0) return [];

  return (await db
    .select({
      query: sql<string>`${gscDailyQueryPage.query}`,
      pageId: sql<number | null>`MAX(${gscDailyQueryPage.pageId})`,
      pageUrl: sql<string>`${gscDailyQueryPage.pageUrl}`,
      clicks: sql`SUM(${gscDailyQueryPage.clicks})`,
      impressions: sql`SUM(${gscDailyQueryPage.impressions})`,
      position: sql`
        SUM(${gscDailyQueryPage.position} * CASE WHEN ${gscDailyQueryPage.impressions} > 0 THEN ${gscDailyQueryPage.impressions} ELSE 1 END) * 1.0 /
        NULLIF(SUM(CASE WHEN ${gscDailyQueryPage.impressions} > 0 THEN ${gscDailyQueryPage.impressions} ELSE 1 END), 0)
      `,
    })
    .from(gscDailyQueryPage)
    .where(
      and(
        inArray(gscDailyQueryPage.projectGscPropertyId, propertyIds),
        gte(gscDailyQueryPage.date, startDate),
        lte(gscDailyQueryPage.date, endDate),
        inArray(gscDailyQueryPage.query, queryTexts),
      ),
    )
    .groupBy(sql`${gscDailyQueryPage.query}`, sql`${gscDailyQueryPage.pageUrl}`)
    .execute()) as AggregatedQueryPageRow[];
}

/**
 * Raw `gsc_daily_query` (`country === "all"`) or `gsc_daily_query_country`
 * rows for a single query text over a date range — consumed twice by
 * server/api/projects/[cuid]/queries/[query].get.ts (the current window and
 * the comparison window) and passed straight into
 * `aggregateProjectQueryDetail` for shaping.
 */
export async function queryDetailTrendRows(
  propertyIds: number[],
  startDate: string,
  endDate: string,
  queryText: string,
  country: string,
) {
  if (propertyIds.length === 0) return [];

  if (country === "all") {
    return db
      .select()
      .from(gscDailyQuery)
      .where(
        and(
          inArray(gscDailyQuery.projectGscPropertyId, propertyIds),
          gte(gscDailyQuery.date, startDate),
          lte(gscDailyQuery.date, endDate),
          eq(gscDailyQuery.query, queryText),
        ),
      )
      .execute();
  }

  return db
    .select()
    .from(gscDailyQueryCountry)
    .where(
      and(
        inArray(gscDailyQueryCountry.projectGscPropertyId, propertyIds),
        gte(gscDailyQueryCountry.date, startDate),
        lte(gscDailyQueryCountry.date, endDate),
        eq(gscDailyQueryCountry.country, country),
        eq(gscDailyQueryCountry.query, queryText),
      ),
    )
    .execute();
}

/**
 * Raw `gsc_daily_query_page` rows for a single query text over a date
 * range — consumed twice by
 * server/api/projects/[cuid]/queries/[query].get.ts (current + comparison
 * window). Country-independent: `gsc_daily_query_page` has no country
 * dimension.
 */
export async function queryDetailPageRows(
  propertyIds: number[],
  startDate: string,
  endDate: string,
  queryText: string,
) {
  if (propertyIds.length === 0) return [];

  return db
    .select()
    .from(gscDailyQueryPage)
    .where(
      and(
        inArray(gscDailyQueryPage.projectGscPropertyId, propertyIds),
        gte(gscDailyQueryPage.date, startDate),
        lte(gscDailyQueryPage.date, endDate),
        eq(gscDailyQueryPage.query, queryText),
      ),
    )
    .execute();
}

/**
 * Raw `gsc_daily_query_page` rows for a single query text over a half-open
 * historical lookback window (`[startDate, beforeDate)`), used by
 * server/api/projects/[cuid]/queries/[query].get.ts to find pages that used
 * to rank for this query before the current window started. Callers compute
 * `startDate` via `subtractDaysIso(filters.startDate,
 * HISTORICAL_PAGE_LOOKBACK_DAYS)`; this repository only enforces the bound.
 */
export async function queryDetailHistoricalPageRows(
  propertyIds: number[],
  startDate: string,
  beforeDate: string,
  queryText: string,
) {
  if (propertyIds.length === 0) return [];

  return db
    .select()
    .from(gscDailyQueryPage)
    .where(
      and(
        inArray(gscDailyQueryPage.projectGscPropertyId, propertyIds),
        gte(gscDailyQueryPage.date, startDate),
        lt(gscDailyQueryPage.date, beforeDate),
        eq(gscDailyQueryPage.query, queryText),
      ),
    )
    .execute();
}

/**
 * Raw `gsc_daily_query_page` rows for a fixed page (identified by either its
 * numeric id or its URL, matching either equivalent-URL variant the same way
 * the original endpoint did) over a date range — consumed twice by
 * server/api/projects/[cuid]/pages/[slug].get.ts (current + comparison
 * window) to build the "top queries for this page" section. Returns `[]`
 * without querying when both `pageIds` and `pageUrls` are empty.
 */
export async function queryPageRowsByPages(
  propertyIds: number[],
  startDate: string,
  endDate: string,
  pageIds: number[],
  pageUrls: string[],
) {
  if (propertyIds.length === 0) return [];
  if (pageIds.length === 0 && pageUrls.length === 0) return [];

  return db
    .select()
    .from(gscDailyQueryPage)
    .where(
      and(
        inArray(gscDailyQueryPage.projectGscPropertyId, propertyIds),
        gte(gscDailyQueryPage.date, startDate),
        lte(gscDailyQueryPage.date, endDate),
        or(
          inArray(gscDailyQueryPage.pageId, pageIds),
          inArray(gscDailyQueryPage.pageUrl, pageUrls),
        ),
      ),
    )
    .execute();
}

export type RankingKeywordCountRow = {
  date: unknown;
  top1: unknown;
  top3: unknown;
  top10: unknown;
};

/**
 * Per-day count of distinct queries whose that-day's position falls in the
 * top1/top3/top10 bucket, from `gsc_daily_query` (`country === "all"`) or
 * `gsc_daily_query_country`. Consumed by
 * server/api/projects/[cuid]/overview.get.ts's ranking trend.
 */
export async function rankingKeywordDailyCounts(
  propertyIds: number[],
  startDate: string,
  endDate: string,
  country: string,
): Promise<RankingKeywordCountRow[]> {
  if (propertyIds.length === 0) return [];

  if (country === "all") {
    return (await db
      .select({
        date: sql`${gscDailyQuery.date}`,
        top1: sql`COUNT(DISTINCT ${gscDailyQuery.query}) FILTER (WHERE ${gscDailyQuery.position} <= 1)`,
        top3: sql`COUNT(DISTINCT ${gscDailyQuery.query}) FILTER (WHERE ${gscDailyQuery.position} <= 3)`,
        top10: sql`COUNT(DISTINCT ${gscDailyQuery.query}) FILTER (WHERE ${gscDailyQuery.position} <= 10)`,
      })
      .from(gscDailyQuery)
      .where(
        and(
          inArray(gscDailyQuery.projectGscPropertyId, propertyIds),
          gte(gscDailyQuery.date, startDate),
          lte(gscDailyQuery.date, endDate),
        ),
      )
      .groupBy(sql`${gscDailyQuery.date}`)
      .execute()) as RankingKeywordCountRow[];
  }

  return (await db
    .select({
      date: sql`${gscDailyQueryCountry.date}`,
      top1: sql`COUNT(DISTINCT ${gscDailyQueryCountry.query}) FILTER (WHERE ${gscDailyQueryCountry.position} <= 1)`,
      top3: sql`COUNT(DISTINCT ${gscDailyQueryCountry.query}) FILTER (WHERE ${gscDailyQueryCountry.position} <= 3)`,
      top10: sql`COUNT(DISTINCT ${gscDailyQueryCountry.query}) FILTER (WHERE ${gscDailyQueryCountry.position} <= 10)`,
    })
    .from(gscDailyQueryCountry)
    .where(
      and(
        inArray(gscDailyQueryCountry.projectGscPropertyId, propertyIds),
        gte(gscDailyQueryCountry.date, startDate),
        lte(gscDailyQueryCountry.date, endDate),
        eq(gscDailyQueryCountry.country, country),
      ),
    )
    .groupBy(sql`${gscDailyQueryCountry.date}`)
    .execute()) as RankingKeywordCountRow[];
}

export type KeywordReachRow = {
  top1: unknown;
  top3: unknown;
  top10: unknown;
};

/**
 * Period "reach": count of distinct queries whose BEST position across the
 * whole `[startDate, endDate]` window falls in the top1/top3/top10 bucket
 * (as opposed to `rankingKeywordDailyCounts`, which counts per-day). Mirrors
 * server/api/projects/[cuid]/overview.get.ts's `keywordReach` closure,
 * including the `position <= 10` filter inside the inner MIN(position)
 * subquery (rows outside top 10 on their best day can never contribute to
 * any bucket, so the subquery narrows before the outer COUNT).
 *
 * The caller (the overview service, Task 4) is responsible for bounding how
 * many of these run concurrently — see
 * server/api/projects/[cuid]/overview.get.ts's `REACH_QUERY_CONCURRENCY`
 * and `#server/utils/concurrency`. That bound spans this repository's
 * queries and gsc-daily-page.repo.ts's `pageReachCounts` together, so it
 * cannot live inside a single repository method.
 */
export async function keywordReachCounts(
  propertyIds: number[],
  startDate: string,
  endDate: string,
  country: string,
): Promise<KeywordReachRow | undefined> {
  if (propertyIds.length === 0) return undefined;

  const reachRows =
    country === "all"
      ? db
          .select({
            query: sql`${gscDailyQuery.query}`.as("query"),
            bestPosition: sql`MIN(${gscDailyQuery.position})`.as(
              "best_position",
            ),
          })
          .from(gscDailyQuery)
          .where(
            and(
              inArray(gscDailyQuery.projectGscPropertyId, propertyIds),
              gte(gscDailyQuery.date, startDate),
              lte(gscDailyQuery.date, endDate),
              lte(gscDailyQuery.position, 10),
            ),
          )
          .groupBy(sql`${gscDailyQuery.query}`)
          .as("ranking_keyword_reach_rows")
      : db
          .select({
            query: sql`${gscDailyQueryCountry.query}`.as("query"),
            bestPosition: sql`MIN(${gscDailyQueryCountry.position})`.as(
              "best_position",
            ),
          })
          .from(gscDailyQueryCountry)
          .where(
            and(
              inArray(gscDailyQueryCountry.projectGscPropertyId, propertyIds),
              gte(gscDailyQueryCountry.date, startDate),
              lte(gscDailyQueryCountry.date, endDate),
              eq(gscDailyQueryCountry.country, country),
              lte(gscDailyQueryCountry.position, 10),
            ),
          )
          .groupBy(sql`${gscDailyQueryCountry.query}`)
          .as("ranking_keyword_reach_rows");

  const [row] = await db
    .select({
      top1: sql`COUNT(*) FILTER (WHERE ${reachRows.bestPosition} <= 1)`,
      top3: sql`COUNT(*) FILTER (WHERE ${reachRows.bestPosition} <= 3)`,
      top10: sql`COUNT(*) FILTER (WHERE ${reachRows.bestPosition} <= 10)`,
    })
    .from(reachRows)
    .execute();

  return row as KeywordReachRow | undefined;
}

/**
 * Total clicks across all queries in a date range, from `gsc_daily_query`
 * (`country === "all"`) or `gsc_daily_query_country`. Consumed by
 * server/api/projects/[cuid]/overview.get.ts's `queryClicks` field.
 */
export async function queryClicksTotal(
  propertyIds: number[],
  startDate: string,
  endDate: string,
  country: string,
): Promise<{ clicks: unknown } | undefined> {
  if (propertyIds.length === 0) return undefined;

  if (country === "all") {
    const [row] = await db
      .select({ clicks: sql`COALESCE(SUM(${gscDailyQuery.clicks}), 0)` })
      .from(gscDailyQuery)
      .where(
        and(
          inArray(gscDailyQuery.projectGscPropertyId, propertyIds),
          gte(gscDailyQuery.date, startDate),
          lte(gscDailyQuery.date, endDate),
        ),
      )
      .execute();
    return row;
  }

  const [row] = await db
    .select({ clicks: sql`COALESCE(SUM(${gscDailyQueryCountry.clicks}), 0)` })
    .from(gscDailyQueryCountry)
    .where(
      and(
        inArray(gscDailyQueryCountry.projectGscPropertyId, propertyIds),
        gte(gscDailyQueryCountry.date, startDate),
        lte(gscDailyQueryCountry.date, endDate),
        eq(gscDailyQueryCountry.country, country),
      ),
    )
    .execute();
  return row;
}

export type DailyPerformanceDriverRow = {
  date: string;
  query: string;
  pageId: number | null;
  pageUrl: string | null;
  clicks: number;
  impressions: number;
  position: number;
};

/**
 * Per-(date, query, page) clicks/impressions/weighted-average-position rows
 * for a single day, from `gsc_daily_query_page` (`country === "all"`, with
 * page attribution) or `gsc_daily_query_country` (specific country, no page
 * attribution — `pageId`/`pageUrl` come back `NULL`), ordered by clicks then
 * impressions descending and capped at 100. Consumed by
 * server/api/projects/[cuid]/performance/daily-details.get.ts's "drivers"
 * section for the selected day.
 */
export async function driverRowsForDate(
  propertyIds: number[],
  date: string,
  country: string,
): Promise<DailyPerformanceDriverRow[]> {
  if (propertyIds.length === 0) return [];

  if (country === "all") {
    return (await db
      .select({
        date: sql<string>`${gscDailyQueryPage.date}`,
        query: sql<string>`${gscDailyQueryPage.query}`,
        pageId: sql<number | null>`MAX(${gscDailyQueryPage.pageId})`,
        pageUrl: sql<string>`${gscDailyQueryPage.pageUrl}`,
        clicks: sql<number>`COALESCE(SUM(${gscDailyQueryPage.clicks}), 0)`,
        impressions: sql<number>`COALESCE(SUM(${gscDailyQueryPage.impressions}), 0)`,
        position: sql<number>`
          SUM(${gscDailyQueryPage.position} * CASE WHEN ${gscDailyQueryPage.impressions} > 0 THEN ${gscDailyQueryPage.impressions} ELSE 1 END) * 1.0 /
          NULLIF(SUM(CASE WHEN ${gscDailyQueryPage.impressions} > 0 THEN ${gscDailyQueryPage.impressions} ELSE 1 END), 0)
        `,
      })
      .from(gscDailyQueryPage)
      .where(
        and(
          inArray(gscDailyQueryPage.projectGscPropertyId, propertyIds),
          eq(gscDailyQueryPage.date, date),
        ),
      )
      .groupBy(
        sql`${gscDailyQueryPage.date}`,
        sql`${gscDailyQueryPage.query}`,
        sql`${gscDailyQueryPage.pageUrl}`,
      )
      .orderBy(
        desc(sql`SUM(${gscDailyQueryPage.clicks})`),
        desc(sql`SUM(${gscDailyQueryPage.impressions})`),
      )
      .limit(100)
      .execute()) as DailyPerformanceDriverRow[];
  }

  return (await db
    .select({
      date: sql<string>`${gscDailyQueryCountry.date}`,
      query: sql<string>`${gscDailyQueryCountry.query}`,
      pageId: sql<number | null>`NULL`,
      pageUrl: sql<string | null>`NULL`,
      clicks: sql<number>`COALESCE(SUM(${gscDailyQueryCountry.clicks}), 0)`,
      impressions: sql<number>`COALESCE(SUM(${gscDailyQueryCountry.impressions}), 0)`,
      position: sql<number>`
        SUM(${gscDailyQueryCountry.position} * CASE WHEN ${gscDailyQueryCountry.impressions} > 0 THEN ${gscDailyQueryCountry.impressions} ELSE 1 END) * 1.0 /
        NULLIF(SUM(CASE WHEN ${gscDailyQueryCountry.impressions} > 0 THEN ${gscDailyQueryCountry.impressions} ELSE 1 END), 0)
      `,
    })
    .from(gscDailyQueryCountry)
    .where(
      and(
        inArray(gscDailyQueryCountry.projectGscPropertyId, propertyIds),
        eq(gscDailyQueryCountry.date, date),
        eq(gscDailyQueryCountry.country, country),
      ),
    )
    .groupBy(
      sql`${gscDailyQueryCountry.date}`,
      sql`${gscDailyQueryCountry.query}`,
    )
    .orderBy(
      desc(sql`SUM(${gscDailyQueryCountry.clicks})`),
      desc(sql`SUM(${gscDailyQueryCountry.impressions})`),
    )
    .limit(100)
    .execute()) as DailyPerformanceDriverRow[];
}

/**
 * Same per-(date, query, page) shape as `driverRowsForDate`, unordered and
 * uncapped, over a date range — consumed by
 * server/api/projects/[cuid]/performance/daily-details.get.ts's 7-day
 * baseline window, which needs every row (to compute a per-driver average)
 * rather than just the day's top 100.
 */
export async function driverRowsByDateRange(
  propertyIds: number[],
  startDate: string,
  endDate: string,
  country: string,
): Promise<DailyPerformanceDriverRow[]> {
  if (propertyIds.length === 0) return [];

  if (country === "all") {
    return (await db
      .select({
        date: sql<string>`${gscDailyQueryPage.date}`,
        query: sql<string>`${gscDailyQueryPage.query}`,
        pageId: sql<number | null>`MAX(${gscDailyQueryPage.pageId})`,
        pageUrl: sql<string>`${gscDailyQueryPage.pageUrl}`,
        clicks: sql<number>`COALESCE(SUM(${gscDailyQueryPage.clicks}), 0)`,
        impressions: sql<number>`COALESCE(SUM(${gscDailyQueryPage.impressions}), 0)`,
        position: sql<number>`
          SUM(${gscDailyQueryPage.position} * CASE WHEN ${gscDailyQueryPage.impressions} > 0 THEN ${gscDailyQueryPage.impressions} ELSE 1 END) * 1.0 /
          NULLIF(SUM(CASE WHEN ${gscDailyQueryPage.impressions} > 0 THEN ${gscDailyQueryPage.impressions} ELSE 1 END), 0)
        `,
      })
      .from(gscDailyQueryPage)
      .where(
        and(
          inArray(gscDailyQueryPage.projectGscPropertyId, propertyIds),
          gte(gscDailyQueryPage.date, startDate),
          lte(gscDailyQueryPage.date, endDate),
        ),
      )
      .groupBy(
        sql`${gscDailyQueryPage.date}`,
        sql`${gscDailyQueryPage.query}`,
        sql`${gscDailyQueryPage.pageUrl}`,
      )
      .execute()) as DailyPerformanceDriverRow[];
  }

  return (await db
    .select({
      date: sql<string>`${gscDailyQueryCountry.date}`,
      query: sql<string>`${gscDailyQueryCountry.query}`,
      pageId: sql<number | null>`NULL`,
      pageUrl: sql<string | null>`NULL`,
      clicks: sql<number>`COALESCE(SUM(${gscDailyQueryCountry.clicks}), 0)`,
      impressions: sql<number>`COALESCE(SUM(${gscDailyQueryCountry.impressions}), 0)`,
      position: sql<number>`
        SUM(${gscDailyQueryCountry.position} * CASE WHEN ${gscDailyQueryCountry.impressions} > 0 THEN ${gscDailyQueryCountry.impressions} ELSE 1 END) * 1.0 /
        NULLIF(SUM(CASE WHEN ${gscDailyQueryCountry.impressions} > 0 THEN ${gscDailyQueryCountry.impressions} ELSE 1 END), 0)
      `,
    })
    .from(gscDailyQueryCountry)
    .where(
      and(
        inArray(gscDailyQueryCountry.projectGscPropertyId, propertyIds),
        gte(gscDailyQueryCountry.date, startDate),
        lte(gscDailyQueryCountry.date, endDate),
        eq(gscDailyQueryCountry.country, country),
      ),
    )
    .groupBy(
      sql`${gscDailyQueryCountry.date}`,
      sql`${gscDailyQueryCountry.query}`,
    )
    .execute()) as DailyPerformanceDriverRow[];
}

export type TopQueryRow = {
  query: string;
  clicks: unknown;
  impressions: unknown;
  position: unknown;
  recentWeightedPositionTotal: unknown;
  recentWeightTotal: unknown;
  previousWeightedPositionTotal: unknown;
  previousWeightTotal: unknown;
};

/**
 * Top 10 queries by clicks over a date range, with raw (undivided)
 * recent/previous weighted-position totals — the caller divides them (see
 * `calculatePositionChange` in server/api/projects/[cuid]/overview.get.ts)
 * to compute the position `change` field. This is a different shape from
 * `aggregatedQueriesByDateRange` (which SQL-divides into `recentPosition`/
 * `previousPosition` directly and caps at 500 rows), so the two are kept as
 * separate methods rather than one parameterized query — merging them would
 * mean inventing a shared generic query builder the two callers don't
 * actually share.
 */
export async function topQueriesByDateRange(
  propertyIds: number[],
  startDate: string,
  endDate: string,
  country: string,
  recentSince: string,
  previousSince: string,
): Promise<TopQueryRow[]> {
  if (propertyIds.length === 0) return [];

  if (country === "all") {
    return (await db
      .select({
        query: sql`${gscDailyQuery.query}`,
        clicks: sql`SUM(${gscDailyQuery.clicks})`,
        impressions: sql`SUM(${gscDailyQuery.impressions})`,
        position: sql`
          SUM(${gscDailyQuery.position} * CASE WHEN ${gscDailyQuery.impressions} > 0 THEN ${gscDailyQuery.impressions} ELSE 1 END) * 1.0 /
          NULLIF(SUM(CASE WHEN ${gscDailyQuery.impressions} > 0 THEN ${gscDailyQuery.impressions} ELSE 1 END), 0)
        `,
        recentWeightedPositionTotal: sql`
          SUM(
            CASE WHEN ${gscDailyQuery.date} >= ${recentSince}
            THEN ${gscDailyQuery.position} * CASE WHEN ${gscDailyQuery.impressions} > 0 THEN ${gscDailyQuery.impressions} ELSE 1 END
            ELSE 0 END
          )`,
        recentWeightTotal: sql`
          SUM(
            CASE WHEN ${gscDailyQuery.date} >= ${recentSince}
            THEN CASE WHEN ${gscDailyQuery.impressions} > 0 THEN ${gscDailyQuery.impressions} ELSE 1 END
            ELSE 0 END
          )`,
        previousWeightedPositionTotal: sql`
          SUM(
            CASE
              WHEN ${gscDailyQuery.date} >= ${previousSince}
               AND ${gscDailyQuery.date} < ${recentSince}
            THEN ${gscDailyQuery.position} * CASE WHEN ${gscDailyQuery.impressions} > 0 THEN ${gscDailyQuery.impressions} ELSE 1 END
            ELSE 0 END
          )`,
        previousWeightTotal: sql`
          SUM(
            CASE
              WHEN ${gscDailyQuery.date} >= ${previousSince}
               AND ${gscDailyQuery.date} < ${recentSince}
            THEN CASE WHEN ${gscDailyQuery.impressions} > 0 THEN ${gscDailyQuery.impressions} ELSE 1 END
            ELSE 0 END
          )`,
      })
      .from(gscDailyQuery)
      .where(
        and(
          inArray(gscDailyQuery.projectGscPropertyId, propertyIds),
          gte(gscDailyQuery.date, startDate),
          lte(gscDailyQuery.date, endDate),
        ),
      )
      .groupBy(sql`${gscDailyQuery.query}`)
      .orderBy(desc(sql`SUM(${gscDailyQuery.clicks})`))
      .limit(10)
      .execute()) as TopQueryRow[];
  }

  return (await db
    .select({
      query: sql`${gscDailyQueryCountry.query}`,
      clicks: sql`SUM(${gscDailyQueryCountry.clicks})`,
      impressions: sql`SUM(${gscDailyQueryCountry.impressions})`,
      position: sql`
        SUM(${gscDailyQueryCountry.position} * CASE WHEN ${gscDailyQueryCountry.impressions} > 0 THEN ${gscDailyQueryCountry.impressions} ELSE 1 END) * 1.0 /
        NULLIF(SUM(CASE WHEN ${gscDailyQueryCountry.impressions} > 0 THEN ${gscDailyQueryCountry.impressions} ELSE 1 END), 0)
      `,
      recentWeightedPositionTotal: sql`
        SUM(
          CASE WHEN ${gscDailyQueryCountry.date} >= ${recentSince}
          THEN ${gscDailyQueryCountry.position} * CASE WHEN ${gscDailyQueryCountry.impressions} > 0 THEN ${gscDailyQueryCountry.impressions} ELSE 1 END
          ELSE 0 END
        )`,
      recentWeightTotal: sql`
        SUM(
          CASE WHEN ${gscDailyQueryCountry.date} >= ${recentSince}
          THEN CASE WHEN ${gscDailyQueryCountry.impressions} > 0 THEN ${gscDailyQueryCountry.impressions} ELSE 1 END
          ELSE 0 END
        )`,
      previousWeightedPositionTotal: sql`
        SUM(
          CASE
            WHEN ${gscDailyQueryCountry.date} >= ${previousSince}
             AND ${gscDailyQueryCountry.date} < ${recentSince}
          THEN ${gscDailyQueryCountry.position} * CASE WHEN ${gscDailyQueryCountry.impressions} > 0 THEN ${gscDailyQueryCountry.impressions} ELSE 1 END
          ELSE 0 END
        )`,
      previousWeightTotal: sql`
        SUM(
          CASE
            WHEN ${gscDailyQueryCountry.date} >= ${previousSince}
             AND ${gscDailyQueryCountry.date} < ${recentSince}
          THEN CASE WHEN ${gscDailyQueryCountry.impressions} > 0 THEN ${gscDailyQueryCountry.impressions} ELSE 1 END
          ELSE 0 END
        )`,
    })
    .from(gscDailyQueryCountry)
    .where(
      and(
        inArray(gscDailyQueryCountry.projectGscPropertyId, propertyIds),
        gte(gscDailyQueryCountry.date, startDate),
        lte(gscDailyQueryCountry.date, endDate),
        eq(gscDailyQueryCountry.country, country),
      ),
    )
    .groupBy(sql`${gscDailyQueryCountry.query}`)
    .orderBy(desc(sql`SUM(${gscDailyQueryCountry.clicks})`))
    .limit(10)
    .execute()) as TopQueryRow[];
}

/**
 * ADDITIVE (sub-project 5, workers-onto-service-layer). The three functions
 * below back server/workers/processors/t2-derive.ts, moved verbatim (query
 * shape unchanged) from `getTopQueries`, `getQueryDailyValues` and
 * `countPositionChanges`.
 */

export type TopQueryByClicksRow = {
  query: string;
  clicks: number;
  impressions: number;
  ctr: number;
  position: number;
};

/**
 * Top `limit` queries by summed clicks over `[startDate, endDate]` (both
 * inclusive, date-only strings), across the given property ids. Moved
 * verbatim from `getTopQueries`'s `gscDailyQuery` half (the
 * `unassigned_keyword_daily` synthetic row is merged in by the caller, not
 * here).
 */
export async function topQueriesByClicksInWindow(
  propertyIds: number[],
  startDate: string,
  endDate: string,
  limit: number,
): Promise<TopQueryByClicksRow[]> {
  if (propertyIds.length === 0) return [];

  return db
    .select({
      query: gscDailyQuery.query,
      clicks: sql<number>`SUM(${gscDailyQuery.clicks})`.mapWith(Number),
      impressions: sql<number>`SUM(${gscDailyQuery.impressions})`.mapWith(
        Number,
      ),
      ctr: sql<number>`AVG(${gscDailyQuery.ctr})`.mapWith(Number),
      position: sql<number>`AVG(${gscDailyQuery.position})`.mapWith(Number),
    })
    .from(gscDailyQuery)
    .where(
      and(
        inArray(gscDailyQuery.projectGscPropertyId, propertyIds),
        gte(gscDailyQuery.date, startDate),
        lte(gscDailyQuery.date, endDate),
      ),
    )
    .groupBy(gscDailyQuery.query)
    .orderBy((t) => desc(t.clicks))
    .limit(limit);
}

/**
 * Raw (ungrouped) daily clicks for one exact query, ordered by date — the
 * volatility input series. Moved verbatim from `getQueryDailyValues`.
 */
export async function clicksSeriesForQuery(
  propertyIds: number[],
  query: string,
  startDate: string,
  endDate: string,
): Promise<number[]> {
  if (propertyIds.length === 0) return [];

  const result = await db
    .select({ clicks: gscDailyQuery.clicks })
    .from(gscDailyQuery)
    .where(
      and(
        inArray(gscDailyQuery.projectGscPropertyId, propertyIds),
        eq(gscDailyQuery.query, query),
        gte(gscDailyQuery.date, startDate),
        lte(gscDailyQuery.date, endDate),
      ),
    )
    .orderBy(gscDailyQuery.date);

  return result.map((r) => r.clicks);
}

export type QueryPositionByDateRow = {
  position: number | null;
  date: string;
};

/**
 * Raw (ungrouped) `(position, date)` pairs for one exact query, ordered by
 * date — the caller counts how many times `position` changes between
 * consecutive days. Moved verbatim from `countPositionChanges`'s query (the
 * counting loop itself stays in the caller).
 */
export async function positionSeriesForQuery(
  propertyIds: number[],
  query: string,
  startDate: string,
  endDate: string,
): Promise<QueryPositionByDateRow[]> {
  if (propertyIds.length === 0) return [];

  return db
    .select({
      position: gscDailyQuery.position,
      date: gscDailyQuery.date,
    })
    .from(gscDailyQuery)
    .where(
      and(
        inArray(gscDailyQuery.projectGscPropertyId, propertyIds),
        eq(gscDailyQuery.query, query),
        gte(gscDailyQuery.date, startDate),
        lte(gscDailyQuery.date, endDate),
      ),
    )
    .orderBy(gscDailyQuery.date);
}

/**
 * ADDITIVE (sub-project 5, workers-onto-service-layer). The two functions
 * below back server/workers/processors/unassigned-keyword-derive.ts, moved
 * verbatim (query shape unchanged) from `loadDailyRows`'s `gscDailyQuery`
 * "assigned" half and `loadCountryRows`'s `gscDailyQueryCountry` half.
 * `endDate` stays optional, matching the original `dateRangePredicates`
 * helper.
 */

export type PropertyDateAssignedTotalsRow = {
  projectGscPropertyId: number;
  date: string;
  clicks: number;
  impressions: number;
};

export async function sumAssignedByPropertyAndDate(
  propertyIds: number[],
  startDate: string,
  endDate?: string,
): Promise<PropertyDateAssignedTotalsRow[]> {
  if (propertyIds.length === 0) return [];

  const predicates = [
    inArray(gscDailyQuery.projectGscPropertyId, propertyIds),
    gte(gscDailyQuery.date, startDate),
  ];
  if (endDate) predicates.push(lte(gscDailyQuery.date, endDate));

  return (await db
    .select({
      projectGscPropertyId: gscDailyQuery.projectGscPropertyId,
      date: gscDailyQuery.date,
      clicks: sql<number>`SUM(${gscDailyQuery.clicks})`,
      impressions: sql<number>`SUM(${gscDailyQuery.impressions})`,
    })
    .from(gscDailyQuery)
    .where(and(...predicates))
    .groupBy(gscDailyQuery.projectGscPropertyId, gscDailyQuery.date)
    .execute()) as PropertyDateAssignedTotalsRow[];
}

export type PropertyDateCountryAssignedTotalsRow = {
  projectGscPropertyId: number;
  date: string;
  country: string;
  clicks: number;
  impressions: number;
};

export async function sumAssignedCountryByPropertyAndDate(
  propertyIds: number[],
  startDate: string,
  endDate?: string,
): Promise<PropertyDateCountryAssignedTotalsRow[]> {
  if (propertyIds.length === 0) return [];

  const predicates = [
    inArray(gscDailyQueryCountry.projectGscPropertyId, propertyIds),
    gte(gscDailyQueryCountry.date, startDate),
  ];
  if (endDate) predicates.push(lte(gscDailyQueryCountry.date, endDate));

  return (await db
    .select({
      projectGscPropertyId: gscDailyQueryCountry.projectGscPropertyId,
      date: gscDailyQueryCountry.date,
      country: gscDailyQueryCountry.country,
      clicks: sql<number>`SUM(${gscDailyQueryCountry.clicks})`,
      impressions: sql<number>`SUM(${gscDailyQueryCountry.impressions})`,
    })
    .from(gscDailyQueryCountry)
    .where(and(...predicates))
    .groupBy(
      gscDailyQueryCountry.projectGscPropertyId,
      gscDailyQueryCountry.date,
      gscDailyQueryCountry.country,
    )
    .execute()) as PropertyDateCountryAssignedTotalsRow[];
}
