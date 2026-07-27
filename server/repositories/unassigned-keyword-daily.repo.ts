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
