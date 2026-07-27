import { and, gte, inArray, lt, lte, or, sql } from "drizzle-orm";

import { db } from "#server/db";
import { unassignedKeywordPageDaily } from "#server/db/schema.postgres";

/**
 * `unassigned_keyword_page_daily` has no country dimension, so every method
 * here is only ever called by its endpoints when `filters.country === "all"`
 * — the caller enforces that, not this repository.
 */

export type UnassignedKeywordPageAggregateRow = {
  pageId: number | null;
  pageUrl: string;
  clicks: unknown;
  impressions: unknown;
  position: null;
};

/**
 * Per-page clicks/impressions totals (position always `null` — the
 * unassigned bucket carries no ranking position) from
 * `unassigned_keyword_page_daily` over a date range, grouped by page URL.
 * Consumed by server/api/projects/[cuid]/queries/[query].get.ts's
 * unassigned-keyword branch (current + comparison window) to build the
 * "which pages attribute to the unassigned bucket" section.
 */
export async function aggregatedByDateRange(
  propertyIds: number[],
  startDate: string,
  endDate: string,
): Promise<UnassignedKeywordPageAggregateRow[]> {
  if (propertyIds.length === 0) return [];

  return (await db
    .select({
      pageId: sql<number | null>`MAX(${unassignedKeywordPageDaily.pageId})`,
      pageUrl: sql<string>`${unassignedKeywordPageDaily.pageUrl}`,
      clicks: sql<number>`SUM(${unassignedKeywordPageDaily.clicks})`,
      impressions: sql<number>`SUM(${unassignedKeywordPageDaily.impressions})`,
      position: sql<null>`NULL`,
    })
    .from(unassignedKeywordPageDaily)
    .where(
      and(
        inArray(
          unassignedKeywordPageDaily.projectGscPropertyId,
          propertyIds,
        ),
        gte(unassignedKeywordPageDaily.date, startDate),
        lte(unassignedKeywordPageDaily.date, endDate),
      ),
    )
    .groupBy(sql`${unassignedKeywordPageDaily.pageUrl}`)
    .execute()) as UnassignedKeywordPageAggregateRow[];
}

export type UnassignedKeywordPageHistoricalRow = {
  date: unknown;
  pageId: number | null;
  pageUrl: string;
  clicks: unknown;
  impressions: unknown;
  position: null;
};

/**
 * Raw (ungrouped) `unassigned_keyword_page_daily` rows over a half-open
 * historical lookback window (`[startDate, beforeDate)`) — the unassigned
 * counterpart of `queryDetailHistoricalPageRows` in gsc-daily-query.repo.ts.
 * Consumed by server/api/projects/[cuid]/queries/[query].get.ts's
 * unassigned-keyword branch to find pages that used to attribute to the
 * bucket before the current window started.
 */
export async function historicalByDateRange(
  propertyIds: number[],
  startDate: string,
  beforeDate: string,
): Promise<UnassignedKeywordPageHistoricalRow[]> {
  if (propertyIds.length === 0) return [];

  return (await db
    .select({
      date: sql<string>`${unassignedKeywordPageDaily.date}`,
      pageId: sql<number | null>`${unassignedKeywordPageDaily.pageId}`,
      pageUrl: sql<string>`${unassignedKeywordPageDaily.pageUrl}`,
      clicks: sql<number>`${unassignedKeywordPageDaily.clicks}`,
      impressions: sql<number>`${unassignedKeywordPageDaily.impressions}`,
      position: sql<null>`NULL`,
    })
    .from(unassignedKeywordPageDaily)
    .where(
      and(
        inArray(
          unassignedKeywordPageDaily.projectGscPropertyId,
          propertyIds,
        ),
        gte(unassignedKeywordPageDaily.date, startDate),
        lt(unassignedKeywordPageDaily.date, beforeDate),
      ),
    )
    .execute()) as UnassignedKeywordPageHistoricalRow[];
}

export type UnassignedKeywordPageRow = {
  date: unknown;
  clicks: unknown;
  impressions: unknown;
  position: null;
};

/**
 * Raw (ungrouped) `unassigned_keyword_page_daily` rows for a fixed page
 * (identified by either its numeric id or one of its equivalent URLs) over a
 * date range — the unassigned counterpart of `queryPageRowsByPages` in
 * gsc-daily-query.repo.ts. Consumed by
 * server/api/projects/[cuid]/pages/[slug].get.ts (current + comparison
 * window) to attribute unassigned-bucket clicks to a page's "top queries"
 * section (the caller stamps the constant `UNASSIGNED_KEYWORD_QUERY` text
 * onto each row; that text lives in shared/utils, not this repository).
 * Returns `[]` without querying when both `pageIds` and `pageUrls` are
 * empty.
 */
export async function rowsByPages(
  propertyIds: number[],
  startDate: string,
  endDate: string,
  pageIds: number[],
  pageUrls: string[],
): Promise<UnassignedKeywordPageRow[]> {
  if (propertyIds.length === 0) return [];
  if (pageIds.length === 0 && pageUrls.length === 0) return [];

  return (await db
    .select({
      date: sql<string>`${unassignedKeywordPageDaily.date}`,
      clicks: sql<number>`${unassignedKeywordPageDaily.clicks}`,
      impressions: sql<number>`${unassignedKeywordPageDaily.impressions}`,
      position: sql<null>`NULL`,
    })
    .from(unassignedKeywordPageDaily)
    .where(
      and(
        inArray(
          unassignedKeywordPageDaily.projectGscPropertyId,
          propertyIds,
        ),
        gte(unassignedKeywordPageDaily.date, startDate),
        lte(unassignedKeywordPageDaily.date, endDate),
        or(
          inArray(unassignedKeywordPageDaily.pageId, pageIds),
          inArray(unassignedKeywordPageDaily.pageUrl, pageUrls),
        ),
      ),
    )
    .execute()) as UnassignedKeywordPageRow[];
}
