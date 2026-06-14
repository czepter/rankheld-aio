import { db } from "#server/db";
import {
  projects,
  pages as projectPages,
  projectGscProperties,
  gscDailyQuery,
  gscDailyQueryCountry,
  gscDailyQueryPage,
  keywordQueries,
  unassignedKeywordDaily,
  unassignedKeywordPageDaily,
} from "#server/db/schema.postgres";
import { and, eq, gte, inArray, lt, lte, sql } from "drizzle-orm";
import {
  HISTORICAL_PAGE_LOOKBACK_DAYS,
  subtractDaysIso,
} from "#server/utils/date-window";
import { auth } from "#server/utils/auth";
import {
  getProjectPerformanceComparisonDateRange,
  getProjectPerformanceRequestFilters,
} from "#server/utils/project-performance-filters";
import { computeKeywordTargetStatus } from "#server/utils/project-keyword-target-pages";
import {
  aggregateProjectQueryDetail,
  type DailyProjectQueryTrendRow,
  type HistoricalProjectQueryPageRow,
} from "#server/utils/project-query-detail";
import type {
  DailyProjectPageRow,
  ProjectPageIdentity,
} from "#server/utils/project-pages";
import { normalizeProjectKeywordQuery } from "~~/shared/utils/keyword-query-normalize";
import {
  UNASSIGNED_KEYWORD_COUNTRY_ALL,
  UNASSIGNED_KEYWORD_NORMALIZED_QUERY,
  UNASSIGNED_KEYWORD_QUERY,
} from "~~/shared/utils/project-unassigned-keyword";

type ProjectRow = {
  id: number;
};

type PropertyRow = {
  id: number;
};

function decodeRouteParam(value: string) {
  try {
    return decodeURIComponent(value);
  } catch {
    return value;
  }
}

export default defineEventHandler(async (event) => {
  const session = await auth.api.getSession({ headers: event.headers });
  const filters = getProjectPerformanceRequestFilters(event);
  const comparisonFilters = getProjectPerformanceComparisonDateRange(filters);

  if (!session?.user?.id) {
    throw createError({ statusCode: 401 });
  }

  const { cuid, query } = getRouterParams(event);
  const keywordQueryId = query as string;

  const projectRows = await db
    .select()
    .from(projects)
    .where(
      and(
        eq(projects.cuid, cuid as string),
        eq(projects.userId, session.user.id),
      ),
    )
    .limit(1)
    .execute();

  if (projectRows.length === 0) {
    throw createError({ statusCode: 404 });
  }

  const project = projectRows[0] as ProjectRow;

  const propertyRows = await db
    .select()
    .from(projectGscProperties)
    .where(eq(projectGscProperties.projectId, project.id))
    .execute();

  const propertyIds = (propertyRows as PropertyRow[]).map((p) => p.id);

  if (propertyIds.length === 0) {
    return {
      keywordQuery: null,
      query: decodeRouteParam(keywordQueryId),
      targetStatus: "unset",
      ...aggregateProjectQueryDetail([], [], []),
    };
  }

  const keywordQueryRows = await db
    .select()
    .from(keywordQueries)
    .where(eq(keywordQueries.projectId, project.id))
    .execute();
  const rawQueryText = decodeRouteParam(keywordQueryId);
  const unassignedKeywordQuery = keywordQueryRows.find(
    (row) => row.normalizedQuery === UNASSIGNED_KEYWORD_NORMALIZED_QUERY,
  );
  const keywordQuery =
    keywordQueryRows.find((row) => row.cuid === keywordQueryId) ??
    (rawQueryText === UNASSIGNED_KEYWORD_QUERY
      ? unassignedKeywordQuery
      : undefined) ??
    keywordQueryRows.find(
      (row) =>
        row.normalizedQuery === normalizeProjectKeywordQuery(rawQueryText),
    );
  const isUnassignedKeyword =
    keywordQuery?.normalizedQuery === UNASSIGNED_KEYWORD_NORMALIZED_QUERY ||
    rawQueryText === UNASSIGNED_KEYWORD_QUERY;
  const queryText = isUnassignedKeyword
    ? UNASSIGNED_KEYWORD_QUERY
    : (keywordQuery?.query ?? rawQueryText);

  const pageIdentityRows = await db
    .select()
    .from(projectPages)
    .where(eq(projectPages.projectId, project.id))
    .execute();
  const pageIdentities: ProjectPageIdentity[] = pageIdentityRows.map(
    (page) => ({
      id: page.id,
      cuid: page.cuid,
      url: page.url,
      canonicalUrl: page.canonicalUrl,
    }),
  );

  if (isUnassignedKeyword) {
    const country =
      filters.country === "all"
        ? UNASSIGNED_KEYWORD_COUNTRY_ALL
        : filters.country;
    const trendRows = (await db
      .select({
        date: sql<string>`${unassignedKeywordDaily.date}`,
        clicks: sql<number>`SUM(${unassignedKeywordDaily.clicks})`,
      })
      .from(unassignedKeywordDaily)
      .where(
        and(
          inArray(unassignedKeywordDaily.projectGscPropertyId, propertyIds),
          gte(unassignedKeywordDaily.date, filters.startDate),
          lte(unassignedKeywordDaily.date, filters.endDate),
          eq(unassignedKeywordDaily.country, country),
        ),
      )
      .groupBy(sql`${unassignedKeywordDaily.date}`)
      .execute()) as DailyProjectQueryTrendRow[];
    const pageRows =
      filters.country === "all"
        ? ((await db
            .select({
              pageId: sql<
                number | null
              >`MAX(${unassignedKeywordPageDaily.pageId})`,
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
                gte(unassignedKeywordPageDaily.date, filters.startDate),
                lte(unassignedKeywordPageDaily.date, filters.endDate),
              ),
            )
            .groupBy(sql`${unassignedKeywordPageDaily.pageUrl}`)
            .execute()) as DailyProjectPageRow[])
        : [];
    const historicalPageRows =
      filters.country === "all"
        ? ((await db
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
                gte(
                  unassignedKeywordPageDaily.date,
                  subtractDaysIso(
                    filters.startDate,
                    HISTORICAL_PAGE_LOOKBACK_DAYS,
                  ),
                ),
                lt(unassignedKeywordPageDaily.date, filters.startDate),
              ),
            )
            .execute()) as HistoricalProjectQueryPageRow[])
        : [];
    const comparisonTrendRows = (await db
      .select({
        date: sql<string>`${unassignedKeywordDaily.date}`,
        clicks: sql<number>`SUM(${unassignedKeywordDaily.clicks})`,
      })
      .from(unassignedKeywordDaily)
      .where(
        and(
          inArray(unassignedKeywordDaily.projectGscPropertyId, propertyIds),
          gte(unassignedKeywordDaily.date, comparisonFilters.startDate),
          lte(unassignedKeywordDaily.date, comparisonFilters.endDate),
          eq(unassignedKeywordDaily.country, country),
        ),
      )
      .groupBy(sql`${unassignedKeywordDaily.date}`)
      .execute()) as DailyProjectQueryTrendRow[];
    const comparisonPageRows =
      filters.country === "all"
        ? ((await db
            .select({
              pageId: sql<
                number | null
              >`MAX(${unassignedKeywordPageDaily.pageId})`,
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
                gte(
                  unassignedKeywordPageDaily.date,
                  comparisonFilters.startDate,
                ),
                lte(unassignedKeywordPageDaily.date, comparisonFilters.endDate),
              ),
            )
            .groupBy(sql`${unassignedKeywordPageDaily.pageUrl}`)
            .execute()) as DailyProjectPageRow[])
        : [];

    return {
      keywordQuery: keywordQuery
        ? {
            id: keywordQuery.cuid,
            firstSeenDate: keywordQuery.firstSeenDate,
            lastSeenDate: keywordQuery.lastSeenDate,
            targetPage: null,
          }
        : null,
      query: UNASSIGNED_KEYWORD_QUERY,
      targetStatus: "unset",
      ...aggregateProjectQueryDetail(
        trendRows,
        pageRows,
        pageIdentities,
        historicalPageRows,
        comparisonTrendRows,
        comparisonPageRows,
      ),
    };
  }

  const trendRows =
    filters.country === "all"
      ? await db
          .select()
          .from(gscDailyQuery)
          .where(
            and(
              inArray(gscDailyQuery.projectGscPropertyId, propertyIds),
              gte(gscDailyQuery.date, filters.startDate),
              lte(gscDailyQuery.date, filters.endDate),
              eq(gscDailyQuery.query, queryText),
            ),
          )
          .execute()
      : await db
          .select()
          .from(gscDailyQueryCountry)
          .where(
            and(
              inArray(gscDailyQueryCountry.projectGscPropertyId, propertyIds),
              gte(gscDailyQueryCountry.date, filters.startDate),
              lte(gscDailyQueryCountry.date, filters.endDate),
              eq(gscDailyQueryCountry.country, filters.country),
              eq(gscDailyQueryCountry.query, queryText),
            ),
          )
          .execute();

  const pageRows = await db
    .select()
    .from(gscDailyQueryPage)
    .where(
      and(
        inArray(gscDailyQueryPage.projectGscPropertyId, propertyIds),
        gte(gscDailyQueryPage.date, filters.startDate),
        lte(gscDailyQueryPage.date, filters.endDate),
        eq(gscDailyQueryPage.query, queryText),
      ),
    )
    .execute();

  const comparisonTrendRows =
    filters.country === "all"
      ? await db
          .select()
          .from(gscDailyQuery)
          .where(
            and(
              inArray(gscDailyQuery.projectGscPropertyId, propertyIds),
              gte(gscDailyQuery.date, comparisonFilters.startDate),
              lte(gscDailyQuery.date, comparisonFilters.endDate),
              eq(gscDailyQuery.query, queryText),
            ),
          )
          .execute()
      : await db
          .select()
          .from(gscDailyQueryCountry)
          .where(
            and(
              inArray(gscDailyQueryCountry.projectGscPropertyId, propertyIds),
              gte(gscDailyQueryCountry.date, comparisonFilters.startDate),
              lte(gscDailyQueryCountry.date, comparisonFilters.endDate),
              eq(gscDailyQueryCountry.country, filters.country),
              eq(gscDailyQueryCountry.query, queryText),
            ),
          )
          .execute();

  const comparisonPageRows = await db
    .select()
    .from(gscDailyQueryPage)
    .where(
      and(
        inArray(gscDailyQueryPage.projectGscPropertyId, propertyIds),
        gte(gscDailyQueryPage.date, comparisonFilters.startDate),
        lte(gscDailyQueryPage.date, comparisonFilters.endDate),
        eq(gscDailyQueryPage.query, queryText),
      ),
    )
    .execute();

  const historicalPageRows = await db
    .select()
    .from(gscDailyQueryPage)
    .where(
      and(
        inArray(gscDailyQueryPage.projectGscPropertyId, propertyIds),
        gte(
          gscDailyQueryPage.date,
          subtractDaysIso(filters.startDate, HISTORICAL_PAGE_LOOKBACK_DAYS),
        ),
        lt(gscDailyQueryPage.date, filters.startDate),
        eq(gscDailyQueryPage.query, queryText),
      ),
    )
    .execute();

  const targetPage =
    typeof keywordQuery?.targetPageId === "number"
      ? pageIdentities.find((page) => page.id === keywordQuery.targetPageId)
      : null;
  const targetPageDto = targetPage
    ? {
        id: targetPage.cuid,
        url: targetPage.url,
      }
    : keywordQuery?.targetPageUrl
      ? {
          id: null,
          url: keywordQuery.targetPageUrl,
        }
      : null;
  const detail = aggregateProjectQueryDetail(
    trendRows,
    pageRows,
    pageIdentities,
    historicalPageRows,
    comparisonTrendRows,
    comparisonPageRows,
  );

  return {
    keywordQuery: keywordQuery
      ? {
          id: keywordQuery.cuid,
          firstSeenDate: keywordQuery.firstSeenDate,
          lastSeenDate: keywordQuery.lastSeenDate,
          targetPage: targetPageDto,
        }
      : null,
    query: queryText,
    targetStatus: computeKeywordTargetStatus(targetPageDto, detail.pages),
    ...detail,
  };
});
