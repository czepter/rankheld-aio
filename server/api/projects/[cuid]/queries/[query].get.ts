import { db } from "#server/db";
import {
  projects,
  pages as projectPages,
  projectGscProperties,
  gscDailyQuery,
  gscDailyQueryCountry,
  gscDailyQueryPage,
} from "#server/db/schema.postgres";
import { and, eq, gte, inArray, lt } from "drizzle-orm";
import { auth } from "#server/utils/auth";
import { getProjectPerformanceRequestFilters } from "#server/utils/project-performance-filters";
import { aggregateProjectQueryDetail } from "#server/utils/project-query-detail";
import type { ProjectPageIdentity } from "#server/utils/project-pages";
import {
  normalizeProjectKeywordQuery,
  refreshProjectKeywordQueriesFromGsc,
} from "#server/utils/project-keyword-queries";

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
      ...aggregateProjectQueryDetail([], [], []),
    };
  }

  const keywordQueryRows = await refreshProjectKeywordQueriesFromGsc({
    projectId: project.id,
    propertyIds,
  });
  const rawQueryText = decodeRouteParam(keywordQueryId);
  const keywordQuery =
    keywordQueryRows.find((row) => row.cuid === keywordQueryId) ??
    keywordQueryRows.find(
      (row) =>
        row.normalizedQuery === normalizeProjectKeywordQuery(rawQueryText),
    );
  const queryText = keywordQuery?.query ?? rawQueryText;

  const trendRows =
    filters.country === "all"
      ? await db
          .select()
          .from(gscDailyQuery)
          .where(
            and(
              inArray(gscDailyQuery.projectGscPropertyId, propertyIds),
              gte(gscDailyQuery.date, filters.since),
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
              gte(gscDailyQueryCountry.date, filters.since),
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
        gte(gscDailyQueryPage.date, filters.since),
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
        lt(gscDailyQueryPage.date, filters.since),
        eq(gscDailyQueryPage.query, queryText),
      ),
    )
    .execute();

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
  const targetPage =
    typeof keywordQuery?.targetPageId === "number"
      ? pageIdentities.find((page) => page.id === keywordQuery.targetPageId)
      : null;

  return {
    keywordQuery: keywordQuery
      ? {
          id: keywordQuery.cuid,
          firstSeenDate: keywordQuery.firstSeenDate,
          lastSeenDate: keywordQuery.lastSeenDate,
          targetPage: targetPage
            ? {
                id: targetPage.cuid,
                url: targetPage.url,
              }
            : keywordQuery.targetPageUrl
              ? {
                  id: null,
                  url: keywordQuery.targetPageUrl,
                }
              : null,
        }
      : null,
    query: queryText,
    ...aggregateProjectQueryDetail(
      trendRows,
      pageRows,
      pageIdentities,
      historicalPageRows,
    ),
  };
});
