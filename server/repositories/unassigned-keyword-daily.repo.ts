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
