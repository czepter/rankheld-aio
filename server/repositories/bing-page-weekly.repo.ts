import { and, asc, desc, eq, gte, inArray, lte, min, sql } from "drizzle-orm";

import { db } from "#server/db";
import { bingPageWeekly } from "#server/db/schema.postgres";

import { chunkForInsert, escapeLike } from "./bing-insert-chunks";
import {
  numberOrNull,
  weeklyAggregateFragments,
  type BingWeeklyAggregate,
  type BingWeeklyListOptions,
  type BingWeeklyTotals,
} from "./bing-weekly-sql";

export type BingPageWeeklyRow = typeof bingPageWeekly.$inferSelect;
export type NewBingPageWeekly = typeof bingPageWeekly.$inferInsert;

export type BingPageAggregateRow = BingWeeklyAggregate & {
  pageUrl: string;
  pageId: number | null;
  firstPeriod: string;
  lastPeriod: string;
};

const PARAMETERS_PER_ROW = 9;

/** Upserts on (site, period, page url); the newest fetch wins. */
export async function upsertRows(
  rows: readonly NewBingPageWeekly[],
): Promise<void> {
  for (const chunk of chunkForInsert(rows, PARAMETERS_PER_ROW)) {
    await db
      .insert(bingPageWeekly)
      .values([...chunk])
      .onConflictDoUpdate({
        target: [
          bingPageWeekly.projectBingSiteId,
          bingPageWeekly.periodDate,
          bingPageWeekly.pageUrl,
        ],
        set: {
          clicks: sql`excluded.clicks`,
          impressions: sql`excluded.impressions`,
          avgClickPosition: sql`excluded.avg_click_position`,
          avgImpressionPosition: sql`excluded.avg_impression_position`,
          pageId: sql`coalesce(excluded.page_id, ${bingPageWeekly.pageId})`,
          fetchedAt: sql`now()`,
        },
      })
      .execute();
  }
}

/** Pages summed over the weeks in range, paged, with the full count. */
export async function listAggregated(
  siteId: number,
  options: BingWeeklyListOptions,
): Promise<{ rows: BingPageAggregateRow[]; total: number }> {
  const agg = weeklyAggregateFragments(bingPageWeekly);
  const direction = options.direction ?? "desc";
  const order = direction === "asc" ? asc : desc;
  const sortKey = options.sort ?? "clicks";
  const sortExpr = {
    clicks: agg.clicks,
    impressions: agg.impressions,
    ctr: agg.ctr,
    position: agg.impressionPosition,
    label: bingPageWeekly.pageUrl,
  }[sortKey];

  const rows = await db
    .select({
      pageUrl: bingPageWeekly.pageUrl,
      pageId: sql<number | null>`max(${bingPageWeekly.pageId})::int`,
      clicks: agg.clicks,
      impressions: agg.impressions,
      impressionPosition: agg.impressionPosition,
      clickPosition: agg.clickPosition,
      firstPeriod: sql<string>`min(${bingPageWeekly.periodDate})::text`,
      lastPeriod: sql<string>`max(${bingPageWeekly.periodDate})::text`,
      total: sql<number>`count(*) over ()::int`,
    })
    .from(bingPageWeekly)
    .where(
      and(
        eq(bingPageWeekly.projectBingSiteId, siteId),
        gte(bingPageWeekly.periodDate, options.from),
        lte(bingPageWeekly.periodDate, options.to),
        options.search
          ? sql`${bingPageWeekly.pageUrl} ilike ${`%${escapeLike(options.search)}%`}`
          : undefined,
      ),
    )
    .groupBy(bingPageWeekly.pageUrl)
    .orderBy(
      sortKey === "position"
        ? sql`${agg.impressionPosition} ${sql.raw(direction)} nulls last`
        : order(sortExpr),
      asc(bingPageWeekly.pageUrl),
    )
    .limit(options.limit)
    .offset(options.offset);

  return {
    rows: rows.map(({ total: _total, ...row }) => ({
      ...row,
      impressionPosition: numberOrNull(row.impressionPosition),
      clickPosition: numberOrNull(row.clickPosition),
    })),
    total: rows[0]?.total ?? 0,
  };
}

/** The weekly series of one page URL. */
export async function findPage(
  siteId: number,
  pageUrl: string,
  from: string,
  to: string,
): Promise<BingPageWeeklyRow[]> {
  return db
    .select()
    .from(bingPageWeekly)
    .where(
      and(
        eq(bingPageWeekly.projectBingSiteId, siteId),
        eq(bingPageWeekly.pageUrl, pageUrl),
        gte(bingPageWeekly.periodDate, from),
        lte(bingPageWeekly.periodDate, to),
      ),
    )
    .orderBy(asc(bingPageWeekly.periodDate));
}

/** Sums over all page rows of the weeks in range. */
export async function totals(
  siteId: number,
  from: string,
  to: string,
): Promise<BingWeeklyTotals> {
  const agg = weeklyAggregateFragments(bingPageWeekly);
  const [row] = await db
    .select({
      clicks: agg.clicks,
      impressions: agg.impressions,
      impressionPosition: agg.impressionPosition,
      clickPosition: agg.clickPosition,
      distinctKeys: sql<number>`count(distinct ${bingPageWeekly.pageUrl})::int`,
    })
    .from(bingPageWeekly)
    .where(
      and(
        eq(bingPageWeekly.projectBingSiteId, siteId),
        gte(bingPageWeekly.periodDate, from),
        lte(bingPageWeekly.periodDate, to),
      ),
    );
  return {
    clicks: row?.clicks ?? 0,
    impressions: row?.impressions ?? 0,
    impressionPosition: numberOrNull(row?.impressionPosition),
    clickPosition: numberOrNull(row?.clickPosition),
    distinctKeys: row?.distinctKeys ?? 0,
  };
}

/** All-time first week per page URL, for the "new" flag. */
export async function firstSeenPeriods(
  siteId: number,
  urls: readonly string[],
): Promise<Map<string, string>> {
  if (urls.length === 0) return new Map();
  const rows = await db
    .select({
      url: bingPageWeekly.pageUrl,
      first: sql<string>`${min(bingPageWeekly.periodDate)}::text`,
    })
    .from(bingPageWeekly)
    .where(
      and(
        eq(bingPageWeekly.projectBingSiteId, siteId),
        inArray(bingPageWeekly.pageUrl, [...urls]),
      ),
    )
    .groupBy(bingPageWeekly.pageUrl);
  return new Map(rows.map((row) => [row.url, row.first]));
}

/** Impression-weighted positions for specific page URLs over the weeks in range. */
export async function impressionPositionsByUrls(
  siteId: number,
  from: string,
  to: string,
  urls: readonly string[],
): Promise<Map<string, number>> {
  const uniqueUrls = [...new Set(urls)];
  if (uniqueUrls.length === 0) return new Map();
  const agg = weeklyAggregateFragments(bingPageWeekly);
  const rows = await db
    .select({
      pageUrl: bingPageWeekly.pageUrl,
      impressionPosition: agg.impressionPosition,
    })
    .from(bingPageWeekly)
    .where(
      and(
        eq(bingPageWeekly.projectBingSiteId, siteId),
        gte(bingPageWeekly.periodDate, from),
        lte(bingPageWeekly.periodDate, to),
        inArray(bingPageWeekly.pageUrl, uniqueUrls),
      ),
    )
    .groupBy(bingPageWeekly.pageUrl);

  const positions = new Map<string, number>();
  for (const row of rows) {
    const position = numberOrNull(row.impressionPosition);
    if (position !== null) {
      positions.set(row.pageUrl, position);
    }
  }
  return positions;
}

/**
 * Sets `page_id` on rows that have none, matching the project's `pages.url`
 * (equal, or equal once a trailing slash is ignored). An optional window keeps
 * the update off old chunks.
 */
export async function linkPageIds(
  siteId: number,
  window?: { startDate: string; endDate: string },
): Promise<void> {
  await db.execute(sql`
    update bing_page_weekly as w
    set page_id = p.id
    from project_bing_sites as s, pages as p
    where s.id = ${siteId}
      and w.project_bing_site_id = s.id
      and w.page_id is null
      and p.project_id = s.project_id
      and (p.url = w.page_url or rtrim(p.url, '/') = rtrim(w.page_url, '/'))
      ${window ? sql`and w.period_date between ${window.startDate}::date and ${window.endDate}::date` : sql``}
  `);
}

export async function coverage(
  siteId: number,
): Promise<{ firstPeriod: string | null; lastPeriod: string | null }> {
  const [row] = await db
    .select({
      firstPeriod: sql<string | null>`min(${bingPageWeekly.periodDate})::text`,
      lastPeriod: sql<string | null>`max(${bingPageWeekly.periodDate})::text`,
    })
    .from(bingPageWeekly)
    .where(eq(bingPageWeekly.projectBingSiteId, siteId));
  return {
    firstPeriod: row?.firstPeriod ?? null,
    lastPeriod: row?.lastPeriod ?? null,
  };
}

export type BingPageKeyStatRow = {
  key: string;
  clicks: number;
  impressions: number;
  /** Smallest weekly impression position; null when Bing sent none. */
  bestPosition: number | null;
  impressionPosition: number | null;
};

/**
 * Every key of the weeks in range with its sums, best weekly position and
 * impression position, for the combined Search Performance counts. Bing sends
 * a bounded top list per week, so reading all keys stays small.
 */
export async function keyStats(
  siteId: number,
  from: string,
  to: string,
): Promise<BingPageKeyStatRow[]> {
  const agg = weeklyAggregateFragments(bingPageWeekly);
  const rows = await db
    .select({
      key: bingPageWeekly.pageUrl,
      clicks: agg.clicks,
      impressions: agg.impressions,
      impressionPosition: agg.impressionPosition,
      bestPosition: sql<
        number | null
      >`(min(${bingPageWeekly.avgImpressionPosition}) filter (where ${bingPageWeekly.avgImpressionPosition} > 0))::float8`,
    })
    .from(bingPageWeekly)
    .where(
      and(
        eq(bingPageWeekly.projectBingSiteId, siteId),
        gte(bingPageWeekly.periodDate, from),
        lte(bingPageWeekly.periodDate, to),
      ),
    )
    .groupBy(bingPageWeekly.pageUrl);
  return rows.map((row) => ({
    ...row,
    impressionPosition: numberOrNull(row.impressionPosition),
    bestPosition: numberOrNull(row.bestPosition),
  }));
}

export type BingPageWeeklyKeyRow = {
  anchor: string;
  key: string;
  position: number;
  impressions: number;
};

/** Rows with a position, one per (week, key), for the weekly counts. */
export async function weeklyKeyRows(
  siteId: number,
  from: string,
  to: string,
): Promise<BingPageWeeklyKeyRow[]> {
  const rows = await db
    .select({
      anchor: sql<string>`${bingPageWeekly.periodDate}::text`,
      key: bingPageWeekly.pageUrl,
      position: bingPageWeekly.avgImpressionPosition,
      impressions: bingPageWeekly.impressions,
    })
    .from(bingPageWeekly)
    .where(
      and(
        eq(bingPageWeekly.projectBingSiteId, siteId),
        gte(bingPageWeekly.periodDate, from),
        lte(bingPageWeekly.periodDate, to),
        sql`${bingPageWeekly.avgImpressionPosition} > 0`,
      ),
    );
  return rows.map((row) => ({
    anchor: row.anchor,
    key: row.key,
    position: Number(row.position),
    impressions: row.impressions,
  }));
}

/** First week anchor of every key, all time. */
export async function firstPeriodsAll(
  siteId: number,
): Promise<Map<string, string>> {
  const rows = await db
    .select({
      key: bingPageWeekly.pageUrl,
      first: sql<string>`min(${bingPageWeekly.periodDate})::text`,
    })
    .from(bingPageWeekly)
    .where(eq(bingPageWeekly.projectBingSiteId, siteId))
    .groupBy(bingPageWeekly.pageUrl);
  return new Map(rows.map((row) => [row.key, row.first]));
}
