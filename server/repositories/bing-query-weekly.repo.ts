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
