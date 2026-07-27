import { and, eq, gte, inArray, lte, sql } from "drizzle-orm";

import { db } from "#server/db";
import { unassignedKeywordDaily } from "#server/db/schema.postgres";

export type UnassignedKeywordSumRow = {
  clicks: unknown;
  impressions: unknown;
};

/**
 * Summed clicks/impressions from `unassigned_keyword_daily` for the given
 * properties, date range and country (the "anonymized" query bucket GSC
 * reports without a query string attached). Consumed by
 * server/services/performance/overview.ts's `anonymizedQueryClicks` field.
 */
export async function sumByDateRange(
  propertyIds: number[],
  startDate: string,
  endDate: string,
  country: string,
): Promise<UnassignedKeywordSumRow | undefined> {
  if (propertyIds.length === 0) return undefined;

  const [row] = await db
    .select({
      clicks: sql`COALESCE(SUM(${unassignedKeywordDaily.clicks}), 0)`,
      impressions: sql`COALESCE(SUM(${unassignedKeywordDaily.impressions}), 0)`,
    })
    .from(unassignedKeywordDaily)
    .where(
      and(
        inArray(unassignedKeywordDaily.projectGscPropertyId, propertyIds),
        gte(unassignedKeywordDaily.date, startDate),
        lte(unassignedKeywordDaily.date, endDate),
        eq(unassignedKeywordDaily.country, country),
      ),
    )
    .execute();

  return row;
}

export type UnassignedKeywordDailyClicksTrendRow = {
  date: unknown;
  clicks: unknown;
};

/**
 * Per-day clicks total from `unassigned_keyword_daily` over a date range —
 * consumed by server/api/projects/[cuid]/queries/[query].get.ts's
 * unassigned-keyword branch trend (current + comparison window). Unlike
 * `dailyMetricsTrendByDateRange`, this caller has no use for impressions, so
 * it stays a narrower SELECT rather than the endpoint discarding an unused
 * column.
 */
export async function dailyClicksTrendByDateRange(
  propertyIds: number[],
  startDate: string,
  endDate: string,
  country: string,
): Promise<UnassignedKeywordDailyClicksTrendRow[]> {
  if (propertyIds.length === 0) return [];

  return db
    .select({
      date: sql`${unassignedKeywordDaily.date}`,
      clicks: sql`SUM(${unassignedKeywordDaily.clicks})`,
    })
    .from(unassignedKeywordDaily)
    .where(
      and(
        inArray(unassignedKeywordDaily.projectGscPropertyId, propertyIds),
        gte(unassignedKeywordDaily.date, startDate),
        lte(unassignedKeywordDaily.date, endDate),
        eq(unassignedKeywordDaily.country, country),
      ),
    )
    .groupBy(sql`${unassignedKeywordDaily.date}`)
    .execute();
}

export type UnassignedKeywordDailyMetricsTrendRow = {
  date: unknown;
  clicks: unknown;
  impressions: unknown;
  position: null;
};

/**
 * Per-day clicks/impressions totals (with a constant `null` position — GSC
 * never reports a ranking position for the unassigned bucket) from
 * `unassigned_keyword_daily` over a date range — consumed by
 * server/api/projects/[cuid]/performance/daily-details.get.ts for both the
 * selected day (`startDate === endDate`) and the 7-day baseline window.
 */
export async function dailyMetricsTrendByDateRange(
  propertyIds: number[],
  startDate: string,
  endDate: string,
  country: string,
): Promise<UnassignedKeywordDailyMetricsTrendRow[]> {
  if (propertyIds.length === 0) return [];

  return (await db
    .select({
      date: sql`${unassignedKeywordDaily.date}`,
      clicks: sql`COALESCE(SUM(${unassignedKeywordDaily.clicks}), 0)`,
      impressions: sql`COALESCE(SUM(${unassignedKeywordDaily.impressions}), 0)`,
      position: sql<null>`NULL`,
    })
    .from(unassignedKeywordDaily)
    .where(
      and(
        inArray(unassignedKeywordDaily.projectGscPropertyId, propertyIds),
        gte(unassignedKeywordDaily.date, startDate),
        lte(unassignedKeywordDaily.date, endDate),
        eq(unassignedKeywordDaily.country, country),
      ),
    )
    .groupBy(sql`${unassignedKeywordDaily.date}`)
    .execute()) as UnassignedKeywordDailyMetricsTrendRow[];
}

export type UnassignedKeywordSumWithSeenRangeRow = {
  clicks: unknown;
  impressions: unknown;
  firstSeenDate: string | null;
  lastSeenDate: string | null;
};

/**
 * Same aggregation as `sumByDateRange`, plus the earliest/latest `date`
 * seen in the window — consumed by
 * server/api/projects/[cuid]/queries.get.ts's synthetic unassigned-keyword
 * row (`firstSeenDate`/`lastSeenDate` fall back to this when the project has
 * no `keyword_queries` row for the unassigned bucket yet). Kept as a
 * separate method from `sumByDateRange` rather than widening that one's
 * return shape, since `sumByDateRange`'s existing callers (the overview
 * service) only read `clicks`/`impressions` and its committed
 * characterization snapshot should not need to move for an unrelated
 * caller's extra columns.
 */
export async function sumWithSeenRangeByDateRange(
  propertyIds: number[],
  startDate: string,
  endDate: string,
  country: string,
): Promise<UnassignedKeywordSumWithSeenRangeRow | undefined> {
  if (propertyIds.length === 0) return undefined;

  const [row] = await db
    .select({
      clicks: sql`COALESCE(SUM(${unassignedKeywordDaily.clicks}), 0)`,
      impressions: sql`COALESCE(SUM(${unassignedKeywordDaily.impressions}), 0)`,
      firstSeenDate: sql<string | null>`MIN(${unassignedKeywordDaily.date})`,
      lastSeenDate: sql<string | null>`MAX(${unassignedKeywordDaily.date})`,
    })
    .from(unassignedKeywordDaily)
    .where(
      and(
        inArray(unassignedKeywordDaily.projectGscPropertyId, propertyIds),
        gte(unassignedKeywordDaily.date, startDate),
        lte(unassignedKeywordDaily.date, endDate),
        eq(unassignedKeywordDaily.country, country),
      ),
    )
    .execute();

  return row;
}
