import { and, eq, gte, inArray, lte, sql } from "drizzle-orm";
import { db } from "#server/db";
import {
  gscDailyQuery,
  gscDailyQueryCountry,
  gscDailyQueryPage,
} from "#server/db/schema.postgres";
import { withDbRetry } from "#server/utils/db-retry";

/**
 * Distinct (query, pageUrl) pairs for the matched set in the window. The caller
 * folds these per group into a distinct-page count.
 */
export async function fetchKeywordGroupQueryPagePairs(args: {
  propertyIds: number[];
  queries: string[];
  startDate: string;
  endDate: string;
}): Promise<{ query: string; pageUrl: string }[]> {
  const { propertyIds, queries, startDate, endDate } = args;
  if (queries.length === 0 || propertyIds.length === 0) return [];

  return (await withDbRetry(async () =>
    db
      .select({
        query: sql<string>`${gscDailyQueryPage.query}`,
        pageUrl: sql<string>`${gscDailyQueryPage.pageUrl}`,
      })
      .from(gscDailyQueryPage)
      .where(
        and(
          inArray(gscDailyQueryPage.projectGscPropertyId, propertyIds),
          gte(gscDailyQueryPage.date, startDate),
          lte(gscDailyQueryPage.date, endDate),
          inArray(gscDailyQueryPage.query, queries),
        ),
      )
      .groupBy(
        sql`${gscDailyQueryPage.query}`,
        sql`${gscDailyQueryPage.pageUrl}`,
      )
      .execute(),
  )) as { query: string; pageUrl: string }[];
}

/**
 * Subset of `queries` that had any impressions in the window (period-active).
 */
export async function fetchActiveQueries(args: {
  propertyIds: number[];
  country: string;
  queries: string[];
  startDate: string;
  endDate: string;
}): Promise<Set<string>> {
  const { propertyIds, country, queries, startDate, endDate } = args;
  if (queries.length === 0 || propertyIds.length === 0) return new Set();

  const rows = (await withDbRetry(async () =>
    country === "all"
      ? await db
          .select({ query: sql<string>`${gscDailyQuery.query}` })
          .from(gscDailyQuery)
          .where(
            and(
              inArray(gscDailyQuery.projectGscPropertyId, propertyIds),
              gte(gscDailyQuery.date, startDate),
              lte(gscDailyQuery.date, endDate),
              inArray(gscDailyQuery.query, queries),
            ),
          )
          .groupBy(sql`${gscDailyQuery.query}`)
          .having(sql`SUM(${gscDailyQuery.impressions}) > 0`)
          .execute()
      : await db
          .select({ query: sql<string>`${gscDailyQueryCountry.query}` })
          .from(gscDailyQueryCountry)
          .where(
            and(
              inArray(gscDailyQueryCountry.projectGscPropertyId, propertyIds),
              gte(gscDailyQueryCountry.date, startDate),
              lte(gscDailyQueryCountry.date, endDate),
              eq(gscDailyQueryCountry.country, country),
              inArray(gscDailyQueryCountry.query, queries),
            ),
          )
          .groupBy(sql`${gscDailyQueryCountry.query}`)
          .having(sql`SUM(${gscDailyQueryCountry.impressions}) > 0`)
          .execute(),
  )) as { query: string }[];

  return new Set(rows.map((row) => row.query));
}
