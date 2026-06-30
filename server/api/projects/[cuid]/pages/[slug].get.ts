import { db } from "#server/db";
import {
  projects,
  pages as projectPages,
  pageStateEvents,
  projectGscProperties,
  gscDailyPage,
  gscDailyPageCountry,
  gscDailyQueryPage,
  keywordQueries,
  unassignedKeywordPageDaily,
  sitemapUrlMembershipEvents,
} from "#server/db/schema.postgres";
import { and, desc, eq, gte, inArray, lte, or, sql } from "drizzle-orm";
import { auth } from "#server/utils/auth";
import {
  getProjectPerformanceComparisonDateRange,
  getProjectPerformanceRequestFilters,
} from "#server/utils/project-performance-filters";
import {
  aggregateProjectPageDetail,
  buildProjectPageStatus,
} from "#server/utils/project-page-detail";
import type {
  DailyProjectPageQueryRow,
  ProjectPageStatusEventRow,
} from "#server/utils/project-page-detail";
import {
  resolveCanonicalProjectPageIdentity,
  resolveEquivalentProjectPageIdentities,
} from "#server/utils/project-pages";
import { normalizeProjectKeywordQuery } from "~~/shared/utils/keyword-query-normalize";
import {
  UNASSIGNED_KEYWORD_NORMALIZED_QUERY,
  UNASSIGNED_KEYWORD_QUERY,
} from "~~/shared/utils/project-unassigned-keyword";

type ProjectRow = {
  id: number;
};

type PageRow = {
  id: number;
  cuid: string;
  url: string;
  canonicalUrl: string | null;
  metaRobots: string | null;
  robotsBlocked: boolean | null;
  firstSeenDate: Date | string | null;
  createdAt: Date | string | null;
  statusCode: number | null;
  lastStatusCheckAt: Date | string | null;
};

type PropertyRow = {
  id: number;
};

export default defineEventHandler(async (event) => {
  const session = await auth.api.getSession({ headers: event.headers });
  const filters = getProjectPerformanceRequestFilters(event);
  const comparisonFilters = getProjectPerformanceComparisonDateRange(filters);

  if (!session?.user?.id) {
    throw createError({ statusCode: 401 });
  }

  const { cuid, slug } = getRouterParams(event);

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

  const pageRows = await db
    .select()
    .from(projectPages)
    .where(eq(projectPages.projectId, project.id))
    .execute();
  const pageIdentities = (pageRows as PageRow[]).map((row) => ({
    id: row.id,
    cuid: row.cuid,
    url: row.url,
    canonicalUrl: row.canonicalUrl,
    statusCode: row.statusCode,
  }));
  const pageRecord = (pageRows as PageRow[]).find(
    (row) => row.cuid === (slug as string),
  );

  if (!pageRecord) {
    throw createError({ statusCode: 404 });
  }

  const page = {
    id: pageRecord.id,
    cuid: pageRecord.cuid,
    url: pageRecord.url,
    canonicalUrl: pageRecord.canonicalUrl,
    statusCode: pageRecord.statusCode,
  };
  const equivalentPages = resolveEquivalentProjectPageIdentities(
    page,
    pageIdentities,
  );
  const canonicalPage = resolveCanonicalProjectPageIdentity(
    page,
    pageIdentities,
  );
  const canonicalPageRecord =
    (pageRows as PageRow[]).find((row) => row.id === canonicalPage.id) ??
    pageRecord;
  const equivalentPageIds = equivalentPages.map((row) => row.id);
  const equivalentPageUrls = equivalentPages.map((row) => row.url);
  const sitemapMembershipRows =
    equivalentPageUrls.length > 0
      ? await db
          .select()
          .from(sitemapUrlMembershipEvents)
          .where(
            and(
              eq(sitemapUrlMembershipEvents.projectId, project.id),
              inArray(sitemapUrlMembershipEvents.pageUrl, equivalentPageUrls),
              eq(sitemapUrlMembershipEvents.event, "added"),
            ),
          )
          .orderBy(desc(sitemapUrlMembershipEvents.capturedAt))
          .limit(1)
          .execute()
      : [];
  const discoveredVia = sitemapMembershipRows[0]?.sitemapId ?? null;
  const statusEventRows = await db
    .select()
    .from(pageStateEvents)
    .where(
      and(
        eq(pageStateEvents.projectId, project.id),
        eq(pageStateEvents.pageId, canonicalPageRecord.id),
      ),
    )
    .orderBy(desc(pageStateEvents.capturedAt))
    .limit(20)
    .execute();
  const typedStatusEventRows: ProjectPageStatusEventRow[] = statusEventRows.map(
    (event) => ({
      capturedAt: event.capturedAt,
      statusCode: event.statusCode,
      redirectChain: event.redirectChain,
      finalUrl: event.finalUrl,
      canonicalUrl: event.canonicalUrl,
      metaRobots: event.metaRobots,
      robotsBlocked: event.robotsBlocked,
      errorMessage: event.errorMessage,
    }),
  );
  const pageStatus = buildProjectPageStatus(
    {
      firstSeenDate: canonicalPageRecord.firstSeenDate,
      createdAt: canonicalPageRecord.createdAt,
      canonicalUrl: canonicalPageRecord.canonicalUrl,
      metaRobots: canonicalPageRecord.metaRobots,
      robotsBlocked: canonicalPageRecord.robotsBlocked,
      statusCode: canonicalPageRecord.statusCode,
      lastStatusCheckAt: canonicalPageRecord.lastStatusCheckAt,
    },
    discoveredVia,
    typedStatusEventRows,
  );

  const propertyRows = await db
    .select()
    .from(projectGscProperties)
    .where(eq(projectGscProperties.projectId, project.id))
    .execute();
  const propertyIds = (propertyRows as PropertyRow[]).map((p) => p.id);
  const keywordQueryRows = await db
    .select()
    .from(keywordQueries)
    .where(eq(keywordQueries.projectId, project.id))
    .execute();
  const keywordQueryByNormalizedQuery = new Map(
    keywordQueryRows.map((row) => [row.normalizedQuery, row]),
  );

  if (propertyIds.length === 0) {
    const detail = aggregateProjectPageDetail([], [], [], []);

    return {
      ...detail,
      page: {
        id: canonicalPage.cuid,
        url: canonicalPage.url,
        ...pageStatus,
      },
    };
  }

  const pagePredicate = or(
    inArray(gscDailyPage.pageId, equivalentPageIds),
    inArray(gscDailyPage.pageUrl, equivalentPageUrls),
  )!;
  const pageCountryPredicate = or(
    inArray(gscDailyPageCountry.pageId, equivalentPageIds),
    inArray(gscDailyPageCountry.pageUrl, equivalentPageUrls),
  )!;
  const queryPagePredicate = or(
    inArray(gscDailyQueryPage.pageId, equivalentPageIds),
    inArray(gscDailyQueryPage.pageUrl, equivalentPageUrls),
  )!;
  const unassignedQueryPagePredicate = or(
    inArray(unassignedKeywordPageDaily.pageId, equivalentPageIds),
    inArray(unassignedKeywordPageDaily.pageUrl, equivalentPageUrls),
  )!;

  const trendRows =
    filters.country === "all"
      ? await db
          .select()
          .from(gscDailyPage)
          .where(
            and(
              inArray(gscDailyPage.projectGscPropertyId, propertyIds),
              gte(gscDailyPage.date, filters.startDate),
              lte(gscDailyPage.date, filters.endDate),
              pagePredicate,
            ),
          )
          .execute()
      : await db
          .select()
          .from(gscDailyPageCountry)
          .where(
            and(
              inArray(gscDailyPageCountry.projectGscPropertyId, propertyIds),
              gte(gscDailyPageCountry.date, filters.startDate),
              lte(gscDailyPageCountry.date, filters.endDate),
              eq(gscDailyPageCountry.country, filters.country),
              pageCountryPredicate,
            ),
          )
          .execute();

  const queryRows = await db
    .select()
    .from(gscDailyQueryPage)
    .where(
      and(
        inArray(gscDailyQueryPage.projectGscPropertyId, propertyIds),
        gte(gscDailyQueryPage.date, filters.startDate),
        lte(gscDailyQueryPage.date, filters.endDate),
        queryPagePredicate,
      ),
    )
    .execute();
  const unassignedQueryRows =
    filters.country === "all"
      ? ((await db
          .select({
            date: sql<string>`${unassignedKeywordPageDaily.date}`,
            query: sql<string>`${UNASSIGNED_KEYWORD_QUERY}`,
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
              gte(unassignedKeywordPageDaily.date, filters.startDate),
              lte(unassignedKeywordPageDaily.date, filters.endDate),
              unassignedQueryPagePredicate,
            ),
          )
          .execute()) as DailyProjectPageQueryRow[])
      : [];
  const comparisonTrendRows =
    filters.country === "all"
      ? await db
          .select()
          .from(gscDailyPage)
          .where(
            and(
              inArray(gscDailyPage.projectGscPropertyId, propertyIds),
              gte(gscDailyPage.date, comparisonFilters.startDate),
              lte(gscDailyPage.date, comparisonFilters.endDate),
              pagePredicate,
            ),
          )
          .execute()
      : await db
          .select()
          .from(gscDailyPageCountry)
          .where(
            and(
              inArray(gscDailyPageCountry.projectGscPropertyId, propertyIds),
              gte(gscDailyPageCountry.date, comparisonFilters.startDate),
              lte(gscDailyPageCountry.date, comparisonFilters.endDate),
              eq(gscDailyPageCountry.country, filters.country),
              pageCountryPredicate,
            ),
          )
          .execute();
  const comparisonQueryRows = await db
    .select()
    .from(gscDailyQueryPage)
    .where(
      and(
        inArray(gscDailyQueryPage.projectGscPropertyId, propertyIds),
        gte(gscDailyQueryPage.date, comparisonFilters.startDate),
        lte(gscDailyQueryPage.date, comparisonFilters.endDate),
        queryPagePredicate,
      ),
    )
    .execute();
  const comparisonUnassignedQueryRows =
    filters.country === "all"
      ? ((await db
          .select({
            date: sql<string>`${unassignedKeywordPageDaily.date}`,
            query: sql<string>`${UNASSIGNED_KEYWORD_QUERY}`,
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
              gte(unassignedKeywordPageDaily.date, comparisonFilters.startDate),
              lte(unassignedKeywordPageDaily.date, comparisonFilters.endDate),
              unassignedQueryPagePredicate,
            ),
          )
          .execute()) as DailyProjectPageQueryRow[])
      : [];

  const detail = aggregateProjectPageDetail(
    trendRows,
    [...queryRows, ...unassignedQueryRows],
    comparisonTrendRows,
    [...comparisonQueryRows, ...comparisonUnassignedQueryRows],
  );
  const targetPageById = new Map(pageIdentities.map((page) => [page.id, page]));
  const queries = detail.queries.map((query) => {
    const keywordQuery = keywordQueryByNormalizedQuery.get(
      query.query === UNASSIGNED_KEYWORD_QUERY
        ? UNASSIGNED_KEYWORD_NORMALIZED_QUERY
        : normalizeProjectKeywordQuery(query.query),
    );
    const targetPage =
      typeof keywordQuery?.targetPageId === "number"
        ? targetPageById.get(keywordQuery.targetPageId)
        : null;

    return {
      id: keywordQuery?.cuid ?? "",
      firstSeenDate: keywordQuery?.firstSeenDate ?? null,
      lastSeenDate: keywordQuery?.lastSeenDate ?? null,
      targetPage: targetPage
        ? {
            id: targetPage.cuid,
            url: targetPage.url,
          }
        : keywordQuery?.targetPageUrl
          ? {
              id: null,
              url: keywordQuery.targetPageUrl,
            }
          : null,
      ...query,
    };
  });

  return {
    ...detail,
    queries,
    topQuery: queries[0] ?? null,
    page: {
      id: canonicalPage.cuid,
      url: canonicalPage.url,
      ...pageStatus,
    },
  };
});
