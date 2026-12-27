import { and, asc, desc, eq, gte, inArray, lte, min, sql } from "drizzle-orm";

import { db } from "#server/db";
import { bingQueryWeekly } from "#server/db/schema.postgres";

import { chunkForInsert, escapeLike } from "./bing-insert-chunks";
import {
  numberOrNull,
  weeklyAggregateFragments,
  type BingWeeklyAggregate,
  type BingWeeklyListOptions,
  type BingWeeklyTotals,
} from "./bing-weekly-sql";

export type BingQueryWeeklyRow = typeof bingQueryWeekly.$inferSelect;
export type NewBingQueryWeekly = typeof bingQueryWeekly.$inferInsert;

export type BingQueryAggregateRow = BingWeeklyAggregate & {
  query: string;
  firstPeriod: string;
  lastPeriod: string;
};

const PARAMETERS_PER_ROW = 8;

/** Upserts on (site, period, query); the newest fetch wins. */
export async function upsertRows(
  rows: readonly NewBingQueryWeekly[],
): Promise<void> {
  for (const chunk of chunkForInsert(rows, PARAMETERS_PER_ROW)) {
    await db
      .insert(bingQueryWeekly)
      .values([...chunk])
      .onConflictDoUpdate({
        target: [
          bingQueryWeekly.projectBingSiteId,
          bingQueryWeekly.periodDate,
          bingQueryWeekly.query,
        ],
        set: {
          clicks: sql`excluded.clicks`,
          impressions: sql`excluded.impressions`,
          avgClickPosition: sql`excluded.avg_click_position`,
          avgImpressionPosition: sql`excluded.avg_impression_position`,
          fetchedAt: sql`now()`,
        },
      })
      .execute();
  }
}

/** Queries summed over the weeks in range, paged, with the full count. */
export async function listAggregated(
  siteId: number,
  options: BingWeeklyListOptions,
): Promise<{ rows: BingQueryAggregateRow[]; total: number }> {
  const agg = weeklyAggregateFragments(bingQueryWeekly);
  const direction = options.direction ?? "desc";
  const order = direction === "asc" ? asc : desc;
  const sortExpr = {
    clicks: agg.clicks,
    impressions: agg.impressions,
    ctr: agg.ctr,
    position: agg.impressionPosition,
    label: bingQueryWeekly.query,
  }[options.sort ?? "clicks"];
  const sortKey = options.sort ?? "clicks";

  const rows = await db
    .select({
      query: bingQueryWeekly.query,
      clicks: agg.clicks,
      impressions: agg.impressions,
      impressionPosition: agg.impressionPosition,
      clickPosition: agg.clickPosition,
      firstPeriod: sql<string>`min(${bingQueryWeekly.periodDate})::text`,
      lastPeriod: sql<string>`max(${bingQueryWeekly.periodDate})::text`,
      total: sql<number>`count(*) over ()::int`,
    })
    .from(bingQueryWeekly)
    .where(
      and(
        eq(bingQueryWeekly.projectBingSiteId, siteId),
        gte(bingQueryWeekly.periodDate, options.from),
        lte(bingQueryWeekly.periodDate, options.to),
        options.search
          ? sql`${bingQueryWeekly.query} ilike ${`%${escapeLike(options.search)}%`}`
          : undefined,
      ),
    )
    .groupBy(bingQueryWeekly.query)
    .orderBy(
      sortKey === "position"
        ? sql`${agg.impressionPosition} ${sql.raw(direction)} nulls last`
        : order(sortExpr),
      asc(bingQueryWeekly.query),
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

/** The weekly series of one query. */
export async function findQuery(
  siteId: number,
  query: string,
  from: string,
  to: string,
): Promise<BingQueryWeeklyRow[]> {
  return db
    .select()
    .from(bingQueryWeekly)
    .where(
      and(
        eq(bingQueryWeekly.projectBingSiteId, siteId),
        eq(bingQueryWeekly.query, query),
        gte(bingQueryWeekly.periodDate, from),
        lte(bingQueryWeekly.periodDate, to),
      ),
    )
    .orderBy(asc(bingQueryWeekly.periodDate));
}

/** Sums over all query rows of the weeks in range. */
export async function totals(
  siteId: number,
  from: string,
  to: string,
): Promise<BingWeeklyTotals> {
  const agg = weeklyAggregateFragments(bingQueryWeekly);
  const [row] = await db
    .select({
      clicks: agg.clicks,
      impressions: agg.impressions,
      impressionPosition: agg.impressionPosition,
      clickPosition: agg.clickPosition,
      distinctKeys: sql<number>`count(distinct ${bingQueryWeekly.query})::int`,
    })
    .from(bingQueryWeekly)
    .where(
      and(
        eq(bingQueryWeekly.projectBingSiteId, siteId),
        gte(bingQueryWeekly.periodDate, from),
        lte(bingQueryWeekly.periodDate, to),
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

/** Distinct week anchors Bing holds in range, ascending. */
export async function listPeriods(
  siteId: number,
  from: string,
  to: string,
): Promise<string[]> {
  const rows = await db
    .selectDistinct({
      period: sql<string>`${bingQueryWeekly.periodDate}::text`,
    })
    .from(bingQueryWeekly)
    .where(
      and(
        eq(bingQueryWeekly.projectBingSiteId, siteId),
        gte(bingQueryWeekly.periodDate, from),
        lte(bingQueryWeekly.periodDate, to),
      ),
    )
    .orderBy(sql`1`);
  return rows.map((row) => row.period);
}

/** All-time first week per query, for the "new" flag. */
export async function firstSeenPeriods(
  siteId: number,
  queries: readonly string[],
): Promise<Map<string, string>> {
  if (queries.length === 0) return new Map();
  const rows = await db
    .select({
      query: bingQueryWeekly.query,
      first: sql<string>`${min(bingQueryWeekly.periodDate)}::text`,
    })
    .from(bingQueryWeekly)
    .where(
      and(
        eq(bingQueryWeekly.projectBingSiteId, siteId),
        inArray(bingQueryWeekly.query, [...queries]),
      ),
    )
    .groupBy(bingQueryWeekly.query);
  return new Map(rows.map((row) => [row.query, row.first]));
}

/** Impression-weighted positions for specific queries over the weeks in range. */
export async function impressionPositionsByQueries(
  siteId: number,
  from: string,
  to: string,
  queries: readonly string[],
): Promise<Map<string, number>> {
  const uniqueQueries = [...new Set(queries)];
  if (uniqueQueries.length === 0) return new Map();
  const agg = weeklyAggregateFragments(bingQueryWeekly);
  const rows = await db
    .select({
      query: bingQueryWeekly.query,
      impressionPosition: agg.impressionPosition,
    })
    .from(bingQueryWeekly)
    .where(
      and(
        eq(bingQueryWeekly.projectBingSiteId, siteId),
        inArray(bingQueryWeekly.query, uniqueQueries),
        gte(bingQueryWeekly.periodDate, from),
        lte(bingQueryWeekly.periodDate, to),
      ),
    )
    .groupBy(bingQueryWeekly.query);

  const positions = new Map<string, number>();
  for (const row of rows) {
    const position = numberOrNull(row.impressionPosition);
    if (position !== null) {
      positions.set(row.query, position);
    }
  }
  return positions;
}

export async function coverage(
  siteId: number,
): Promise<{ firstPeriod: string | null; lastPeriod: string | null }> {
  const [row] = await db
    .select({
      firstPeriod: sql<string | null>`min(${bingQueryWeekly.periodDate})::text`,
      lastPeriod: sql<string | null>`max(${bingQueryWeekly.periodDate})::text`,
    })
    .from(bingQueryWeekly)
    .where(eq(bingQueryWeekly.projectBingSiteId, siteId));
  return {
    firstPeriod: row?.firstPeriod ?? null,
    lastPeriod: row?.lastPeriod ?? null,
  };
}

export type BingQueryKeyStatRow = {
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
): Promise<BingQueryKeyStatRow[]> {
  const agg = weeklyAggregateFragments(bingQueryWeekly);
  const rows = await db
    .select({
      key: bingQueryWeekly.query,
      clicks: agg.clicks,
      impressions: agg.impressions,
      impressionPosition: agg.impressionPosition,
      bestPosition: sql<
        number | null
      >`(min(${bingQueryWeekly.avgImpressionPosition}) filter (where ${bingQueryWeekly.avgImpressionPosition} > 0))::float8`,
    })
    .from(bingQueryWeekly)
    .where(
      and(
        eq(bingQueryWeekly.projectBingSiteId, siteId),
        gte(bingQueryWeekly.periodDate, from),
        lte(bingQueryWeekly.periodDate, to),
      ),
    )
    .groupBy(bingQueryWeekly.query);
  return rows.map((row) => ({
    ...row,
    impressionPosition: numberOrNull(row.impressionPosition),
    bestPosition: numberOrNull(row.bestPosition),
  }));
}

export type BingQueryWeeklyKeyRow = {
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
): Promise<BingQueryWeeklyKeyRow[]> {
  const rows = await db
    .select({
      anchor: sql<string>`${bingQueryWeekly.periodDate}::text`,
      key: bingQueryWeekly.query,
      position: bingQueryWeekly.avgImpressionPosition,
      impressions: bingQueryWeekly.impressions,
    })
    .from(bingQueryWeekly)
    .where(
      and(
        eq(bingQueryWeekly.projectBingSiteId, siteId),
        gte(bingQueryWeekly.periodDate, from),
        lte(bingQueryWeekly.periodDate, to),
        sql`${bingQueryWeekly.avgImpressionPosition} > 0`,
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
      key: bingQueryWeekly.query,
      first: sql<string>`min(${bingQueryWeekly.periodDate})::text`,
    })
    .from(bingQueryWeekly)
    .where(eq(bingQueryWeekly.projectBingSiteId, siteId))
    .groupBy(bingQueryWeekly.query);
  return new Map(rows.map((row) => [row.key, row.first]));
}

export type BingPeriodTotalsRow = {
  anchor: string;
  clicks: number;
  impressions: number;
  impressionPosition: number | null;
};

/** Sums and impression position of all query rows, per week in range. */
export async function periodTotals(
  siteId: number,
  from: string,
  to: string,
): Promise<BingPeriodTotalsRow[]> {
  const agg = weeklyAggregateFragments(bingQueryWeekly);
  const rows = await db
    .select({
      anchor: sql<string>`${bingQueryWeekly.periodDate}::text`,
      clicks: agg.clicks,
      impressions: agg.impressions,
      impressionPosition: agg.impressionPosition,
    })
    .from(bingQueryWeekly)
    .where(
      and(
        eq(bingQueryWeekly.projectBingSiteId, siteId),
        gte(bingQueryWeekly.periodDate, from),
        lte(bingQueryWeekly.periodDate, to),
      ),
    )
    .groupBy(bingQueryWeekly.periodDate)
    .orderBy(asc(bingQueryWeekly.periodDate));
  return rows.map((row) => ({
    ...row,
    impressionPosition: numberOrNull(row.impressionPosition),
  }));
}

export type BingQueryWeekRow = {
  anchor: string;
  key: string;
  clicks: number;
  impressions: number;
  /** Impression position of the week; null when Bing sent none. */
  position: number | null;
};

/** Every query row of the weeks in range, one per (week, query). */
export async function weekRows(
  siteId: number,
  from: string,
  to: string,
): Promise<BingQueryWeekRow[]> {
  const rows = await db
    .select({
      anchor: sql<string>`${bingQueryWeekly.periodDate}::text`,
      key: bingQueryWeekly.query,
      clicks: bingQueryWeekly.clicks,
      impressions: bingQueryWeekly.impressions,
      position: bingQueryWeekly.avgImpressionPosition,
    })
    .from(bingQueryWeekly)
    .where(
      and(
        eq(bingQueryWeekly.projectBingSiteId, siteId),
        gte(bingQueryWeekly.periodDate, from),
        lte(bingQueryWeekly.periodDate, to),
      ),
    );
  return rows.map((row) => ({
    ...row,
    position: numberOrNull(row.position),
  }));
}
