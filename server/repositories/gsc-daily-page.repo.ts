import { and, desc, eq, gte, inArray, lte, or, sql } from "drizzle-orm";

import { db } from "#server/db";
import { gscDailyPage, gscDailyPageCountry } from "#server/db/schema.postgres";

/**
 * Every method here is bounded by a mandatory `startDate`/`endDate` SQL
 * range. `gsc_daily_page` and `gsc_daily_page_country` are TimescaleDB
 * hypertables chunked by `date`; filtering in JS instead of SQL forces an
 * Append-scan across every chunk and transiently fails with `53200
 * out_of_memory`. See server/repositories/gsc-daily.repo.ts for the same
 * rationale on `gsc_daily`.
 */

export type DailyPageRow = typeof gscDailyPage.$inferSelect;

/**
 * Every raw `gsc_daily_page` row (one per property/date/page) in the given
 * date range — the caller aggregates in JS. Consumed by the MCP
 * `rankheld_analyze_performance` tool (server/services/performance/mcp-analyze.ts),
 * which needs the row-level `ctr`/`position` values rather than a SQL-side
 * aggregate.
 */
export async function listByDateRange(
  propertyIds: number[],
  startDate: string,
  endDate: string,
): Promise<DailyPageRow[]> {
  if (propertyIds.length === 0) return [];

  return db
    .select()
    .from(gscDailyPage)
    .where(
      and(
        inArray(gscDailyPage.projectGscPropertyId, propertyIds),
        gte(gscDailyPage.date, startDate),
        lte(gscDailyPage.date, endDate),
      ),
    );
}

export type AggregatedPageRow = {
  pageId: unknown;
  pageUrl: string;
  clicks: unknown;
  impressions: unknown;
  position: unknown;
  recentWeightedPositionTotal: unknown;
  recentWeightTotal: unknown;
  previousWeightedPositionTotal: unknown;
  previousWeightTotal: unknown;
};

/**
 * Per-page totals (clicks, impressions, weighted-average position, plus raw
 * recent/previous weighted-position totals for the caller to divide into a
 * position `change`) over `gsc_daily_page` (`country === "all"`) or
 * `gsc_daily_page_country`, ordered by clicks descending.
 *
 * The SELECT shape is byte-identical between
 * server/api/projects/[cuid]/pages.get.ts (no cap — every page) and
 * server/api/projects/[cuid]/overview.get.ts (`topPages`, capped at 10); the
 * only difference is the `LIMIT`, so `limit` is optional here rather than
 * duplicating the query for a `LIMIT`-only difference.
 */
export async function aggregatedPagesByDateRange(
  propertyIds: number[],
  startDate: string,
  endDate: string,
  country: string,
  recentSince: string,
  previousSince: string,
  limit?: number,
): Promise<AggregatedPageRow[]> {
  if (propertyIds.length === 0) return [];

  if (country === "all") {
    const query = db
      .select({
        pageId: sql`MAX(${gscDailyPage.pageId})`,
        pageUrl: sql`${gscDailyPage.pageUrl}`,
        clicks: sql`SUM(${gscDailyPage.clicks})`,
        impressions: sql`SUM(${gscDailyPage.impressions})`,
        position: sql`SUM(${gscDailyPage.position} * CASE WHEN ${gscDailyPage.impressions} > 0 THEN ${gscDailyPage.impressions} ELSE 1 END) * 1.0 / NULLIF(SUM(CASE WHEN ${gscDailyPage.impressions} > 0 THEN ${gscDailyPage.impressions} ELSE 1 END), 0)`,
        recentWeightedPositionTotal: sql`SUM(CASE WHEN ${gscDailyPage.date} >= ${recentSince} THEN ${gscDailyPage.position} * CASE WHEN ${gscDailyPage.impressions} > 0 THEN ${gscDailyPage.impressions} ELSE 1 END ELSE 0 END)`,
        recentWeightTotal: sql`SUM(CASE WHEN ${gscDailyPage.date} >= ${recentSince} THEN CASE WHEN ${gscDailyPage.impressions} > 0 THEN ${gscDailyPage.impressions} ELSE 1 END ELSE 0 END)`,
        previousWeightedPositionTotal: sql`SUM(CASE WHEN ${gscDailyPage.date} >= ${previousSince} AND ${gscDailyPage.date} < ${recentSince} THEN ${gscDailyPage.position} * CASE WHEN ${gscDailyPage.impressions} > 0 THEN ${gscDailyPage.impressions} ELSE 1 END ELSE 0 END)`,
        previousWeightTotal: sql`SUM(CASE WHEN ${gscDailyPage.date} >= ${previousSince} AND ${gscDailyPage.date} < ${recentSince} THEN CASE WHEN ${gscDailyPage.impressions} > 0 THEN ${gscDailyPage.impressions} ELSE 1 END ELSE 0 END)`,
      })
      .from(gscDailyPage)
      .where(
        and(
          inArray(gscDailyPage.projectGscPropertyId, propertyIds),
          gte(gscDailyPage.date, startDate),
          lte(gscDailyPage.date, endDate),
        ),
      )
      .groupBy(sql`${gscDailyPage.pageUrl}`)
      .orderBy(desc(sql`SUM(${gscDailyPage.clicks})`))
      .$dynamic();

    return (await (limit === undefined
      ? query
      : query.limit(limit)
    ).execute()) as AggregatedPageRow[];
  }

  const query = db
    .select({
      pageId: sql`MAX(${gscDailyPageCountry.pageId})`,
      pageUrl: sql`${gscDailyPageCountry.pageUrl}`,
      clicks: sql`SUM(${gscDailyPageCountry.clicks})`,
      impressions: sql`SUM(${gscDailyPageCountry.impressions})`,
      position: sql`SUM(${gscDailyPageCountry.position} * CASE WHEN ${gscDailyPageCountry.impressions} > 0 THEN ${gscDailyPageCountry.impressions} ELSE 1 END) * 1.0 / NULLIF(SUM(CASE WHEN ${gscDailyPageCountry.impressions} > 0 THEN ${gscDailyPageCountry.impressions} ELSE 1 END), 0)`,
      recentWeightedPositionTotal: sql`SUM(CASE WHEN ${gscDailyPageCountry.date} >= ${recentSince} THEN ${gscDailyPageCountry.position} * CASE WHEN ${gscDailyPageCountry.impressions} > 0 THEN ${gscDailyPageCountry.impressions} ELSE 1 END ELSE 0 END)`,
      recentWeightTotal: sql`SUM(CASE WHEN ${gscDailyPageCountry.date} >= ${recentSince} THEN CASE WHEN ${gscDailyPageCountry.impressions} > 0 THEN ${gscDailyPageCountry.impressions} ELSE 1 END ELSE 0 END)`,
      previousWeightedPositionTotal: sql`SUM(CASE WHEN ${gscDailyPageCountry.date} >= ${previousSince} AND ${gscDailyPageCountry.date} < ${recentSince} THEN ${gscDailyPageCountry.position} * CASE WHEN ${gscDailyPageCountry.impressions} > 0 THEN ${gscDailyPageCountry.impressions} ELSE 1 END ELSE 0 END)`,
      previousWeightTotal: sql`SUM(CASE WHEN ${gscDailyPageCountry.date} >= ${previousSince} AND ${gscDailyPageCountry.date} < ${recentSince} THEN CASE WHEN ${gscDailyPageCountry.impressions} > 0 THEN ${gscDailyPageCountry.impressions} ELSE 1 END ELSE 0 END)`,
    })
    .from(gscDailyPageCountry)
    .where(
      and(
        inArray(gscDailyPageCountry.projectGscPropertyId, propertyIds),
        gte(gscDailyPageCountry.date, startDate),
        lte(gscDailyPageCountry.date, endDate),
        eq(gscDailyPageCountry.country, country),
      ),
    )
    .groupBy(sql`${gscDailyPageCountry.pageUrl}`)
    .orderBy(desc(sql`SUM(${gscDailyPageCountry.clicks})`))
    .$dynamic();

  return (await (limit === undefined
    ? query
    : query.limit(limit)
  ).execute()) as AggregatedPageRow[];
}

/**
 * Raw `gsc_daily_page` (`country === "all"`) or `gsc_daily_page_country`
 * rows for a fixed page (identified by either its numeric id or one of its
 * equivalent URLs) over a date range — consumed twice by
 * server/api/projects/[cuid]/pages/[slug].get.ts (current + comparison
 * window). Returns `[]` without querying when both `pageIds` and `pageUrls`
 * are empty.
 */
export async function pageDetailTrendRows(
  propertyIds: number[],
  startDate: string,
  endDate: string,
  pageIds: number[],
  pageUrls: string[],
  country: string,
) {
  if (propertyIds.length === 0) return [];
  if (pageIds.length === 0 && pageUrls.length === 0) return [];

  if (country === "all") {
    return db
      .select()
      .from(gscDailyPage)
      .where(
        and(
          inArray(gscDailyPage.projectGscPropertyId, propertyIds),
          gte(gscDailyPage.date, startDate),
          lte(gscDailyPage.date, endDate),
          or(
            inArray(gscDailyPage.pageId, pageIds),
            inArray(gscDailyPage.pageUrl, pageUrls),
          ),
        ),
      )
      .execute();
  }

  return db
    .select()
    .from(gscDailyPageCountry)
    .where(
      and(
        inArray(gscDailyPageCountry.projectGscPropertyId, propertyIds),
        gte(gscDailyPageCountry.date, startDate),
        lte(gscDailyPageCountry.date, endDate),
        eq(gscDailyPageCountry.country, country),
        or(
          inArray(gscDailyPageCountry.pageId, pageIds),
          inArray(gscDailyPageCountry.pageUrl, pageUrls),
        ),
      ),
    )
    .execute();
}

export type RankingPageCountRow = {
  date: unknown;
  top10: unknown;
};

/**
 * Per-day count of distinct pages whose that-day's position falls in the
 * top10 bucket, from `gsc_daily_page` (`country === "all"`) or
 * `gsc_daily_page_country`. Consumed by
 * server/api/projects/[cuid]/overview.get.ts's ranking trend.
 */
export async function rankingPageDailyCounts(
  propertyIds: number[],
  startDate: string,
  endDate: string,
  country: string,
): Promise<RankingPageCountRow[]> {
  if (propertyIds.length === 0) return [];

  if (country === "all") {
    return (await db
      .select({
        date: sql`${gscDailyPage.date}`,
        top10: sql`COUNT(DISTINCT ${gscDailyPage.pageUrl}) FILTER (WHERE ${gscDailyPage.position} <= 10)`,
      })
      .from(gscDailyPage)
      .where(
        and(
          inArray(gscDailyPage.projectGscPropertyId, propertyIds),
          gte(gscDailyPage.date, startDate),
          lte(gscDailyPage.date, endDate),
        ),
      )
      .groupBy(sql`${gscDailyPage.date}`)
      .execute()) as RankingPageCountRow[];
  }

  return (await db
    .select({
      date: sql`${gscDailyPageCountry.date}`,
      top10: sql`COUNT(DISTINCT ${gscDailyPageCountry.pageUrl}) FILTER (WHERE ${gscDailyPageCountry.position} <= 10)`,
    })
    .from(gscDailyPageCountry)
    .where(
      and(
        inArray(gscDailyPageCountry.projectGscPropertyId, propertyIds),
        gte(gscDailyPageCountry.date, startDate),
        lte(gscDailyPageCountry.date, endDate),
        eq(gscDailyPageCountry.country, country),
      ),
    )
    .groupBy(sql`${gscDailyPageCountry.date}`)
    .execute()) as RankingPageCountRow[];
}

export type PageReachRow = {
  top10: unknown;
};

/**
 * Period "reach": count of distinct pages whose BEST position across the
 * whole `[startDate, endDate]` window falls in the top10 bucket (as opposed
 * to `rankingPageDailyCounts`, which counts per-day). Mirrors
 * server/api/projects/[cuid]/overview.get.ts's `pageReach` closure,
 * including the `position <= 10` filter inside the inner MIN(position)
 * subquery.
 *
 * See `keywordReachCounts` in gsc-daily-query.repo.ts for the note on why
 * the `REACH_QUERY_CONCURRENCY` bound stays in the service layer (Task 4)
 * rather than here: it spans this query and the keyword-reach query
 * together.
 */
export async function pageReachCounts(
  propertyIds: number[],
  startDate: string,
  endDate: string,
  country: string,
): Promise<PageReachRow | undefined> {
  if (propertyIds.length === 0) return undefined;

  const reachRows =
    country === "all"
      ? db
          .select({
            pageUrl: sql`${gscDailyPage.pageUrl}`.as("page_url"),
            bestPosition: sql`MIN(${gscDailyPage.position})`.as(
              "best_position",
            ),
          })
          .from(gscDailyPage)
          .where(
            and(
              inArray(gscDailyPage.projectGscPropertyId, propertyIds),
              gte(gscDailyPage.date, startDate),
              lte(gscDailyPage.date, endDate),
              lte(gscDailyPage.position, 10),
            ),
          )
          .groupBy(sql`${gscDailyPage.pageUrl}`)
          .as("ranking_page_reach_rows")
      : db
          .select({
            pageUrl: sql`${gscDailyPageCountry.pageUrl}`.as("page_url"),
            bestPosition: sql`MIN(${gscDailyPageCountry.position})`.as(
              "best_position",
            ),
          })
          .from(gscDailyPageCountry)
          .where(
            and(
              inArray(gscDailyPageCountry.projectGscPropertyId, propertyIds),
              gte(gscDailyPageCountry.date, startDate),
              lte(gscDailyPageCountry.date, endDate),
              eq(gscDailyPageCountry.country, country),
              lte(gscDailyPageCountry.position, 10),
            ),
          )
          .groupBy(sql`${gscDailyPageCountry.pageUrl}`)
          .as("ranking_page_reach_rows");

  const [row] = await db
    .select({
      top10: sql`COUNT(*) FILTER (WHERE ${reachRows.bestPosition} <= 10)`,
    })
    .from(reachRows)
    .execute();

  return row as PageReachRow | undefined;
}
