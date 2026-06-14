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
} from "#server/db/schema.postgres";
import { and, desc, eq, gte, inArray, lte, or, sql } from "drizzle-orm";
import { auth } from "#server/utils/auth";
import { computeKeywordTargetStatus } from "#server/utils/project-keyword-target-pages";
import { getProjectPerformanceRequestFilters } from "#server/utils/project-performance-filters";
import type {
  KeywordTargetPageDto,
  KeywordTargetRankingPage,
} from "~~/shared/types/keyword-target-pages";
import { normalizeProjectKeywordQuery } from "~~/shared/utils/keyword-query-normalize";
import {
  UNASSIGNED_KEYWORD_COUNTRY_ALL,
  UNASSIGNED_KEYWORD_NORMALIZED_QUERY,
  UNASSIGNED_KEYWORD_QUERY,
} from "~~/shared/utils/project-unassigned-keyword";

type AggregatedQueryRow = {
  query: string;
  clicks: unknown;
  impressions: unknown;
  position: unknown;
  recentPosition: unknown;
  previousPosition: unknown;
};

type AggregatedQueryPageRow = {
  query: string;
  pageId: number | null;
  pageUrl: string;
  clicks: unknown;
  impressions: unknown;
  position: unknown;
};

type AggregatedUnassignedKeywordRow = {
  clicks: unknown;
  impressions: unknown;
  firstSeenDate: string | null;
  lastSeenDate: string | null;
};

type ProjectRow = {
  id: number;
};

type PropertyRow = {
  id: number;
};

function toNumber(value: unknown): number {
  const number = Number(value ?? 0);
  return Number.isFinite(number) ? number : 0;
}

function toNullableNumber(value: unknown): number | null {
  if (value === null || value === undefined) return null;
  const number = Number(value);
  return Number.isFinite(number) ? number : null;
}

export default defineEventHandler(async (event) => {
  const session = await auth.api.getSession({ headers: event.headers });
  const filters = getProjectPerformanceRequestFilters(event);

  if (!session?.user?.id) {
    throw createError({ statusCode: 401 });
  }

  const { cuid } = getRouterParams(event);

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

  const typedPropertyRows = propertyRows as PropertyRow[];
  const propertyIds = typedPropertyRows.map((p) => p.id);

  if (propertyIds.length === 0) {
    return { queries: [] };
  }

  const keywordQueryRows = await db
    .select()
    .from(keywordQueries)
    .where(eq(keywordQueries.projectId, project.id))
    .execute();
  const keywordQueryByNormalizedQuery = new Map(
    keywordQueryRows.map((row) => [row.normalizedQuery, row]),
  );
  const targetPageIds = keywordQueryRows
    .map((row) => row.targetPageId)
    .filter((id): id is number => typeof id === "number");

  const now = new Date();

  const sevenDaysAgo = new Date(now);
  sevenDaysAgo.setDate(now.getDate() - 7);
  const sevenDaysAgoStr = sevenDaysAgo.toISOString().split("T")[0] as string;

  const fourteenDaysAgo = new Date(now);
  fourteenDaysAgo.setDate(now.getDate() - 14);
  const fourteenDaysAgoStr = fourteenDaysAgo
    .toISOString()
    .split("T")[0] as string;

  const queryRows = (
    filters.country === "all"
      ? await db
          .select({
            query: sql`${gscDailyQuery.query}`,
            clicks: sql`SUM(${gscDailyQuery.clicks})`,
            impressions: sql`SUM(${gscDailyQuery.impressions})`,
            position: sql`
            SUM(${gscDailyQuery.position} * CASE WHEN ${gscDailyQuery.impressions} > 0 THEN ${gscDailyQuery.impressions} ELSE 1 END) * 1.0 /
            NULLIF(SUM(CASE WHEN ${gscDailyQuery.impressions} > 0 THEN ${gscDailyQuery.impressions} ELSE 1 END), 0)
          `,
            recentPosition: sql`
            SUM(CASE WHEN ${gscDailyQuery.date} >= ${sevenDaysAgoStr} THEN ${gscDailyQuery.position} * CASE WHEN ${gscDailyQuery.impressions} > 0 THEN ${gscDailyQuery.impressions} ELSE 1 END ELSE 0 END) * 1.0 /
            NULLIF(SUM(CASE WHEN ${gscDailyQuery.date} >= ${sevenDaysAgoStr} THEN CASE WHEN ${gscDailyQuery.impressions} > 0 THEN ${gscDailyQuery.impressions} ELSE 1 END ELSE 0 END), 0)
          `,
            previousPosition: sql`
            SUM(CASE WHEN ${gscDailyQuery.date} >= ${fourteenDaysAgoStr} AND ${gscDailyQuery.date} < ${sevenDaysAgoStr} THEN ${gscDailyQuery.position} * CASE WHEN ${gscDailyQuery.impressions} > 0 THEN ${gscDailyQuery.impressions} ELSE 1 END ELSE 0 END) * 1.0 /
            NULLIF(SUM(CASE WHEN ${gscDailyQuery.date} >= ${fourteenDaysAgoStr} AND ${gscDailyQuery.date} < ${sevenDaysAgoStr} THEN CASE WHEN ${gscDailyQuery.impressions} > 0 THEN ${gscDailyQuery.impressions} ELSE 1 END ELSE 0 END), 0)
          `,
          })
          .from(gscDailyQuery)
          .where(
            and(
              inArray(gscDailyQuery.projectGscPropertyId, propertyIds),
              gte(gscDailyQuery.date, filters.startDate),
              lte(gscDailyQuery.date, filters.endDate),
            ),
          )
          .groupBy(sql`${gscDailyQuery.query}`)
          .orderBy(desc(sql`SUM(${gscDailyQuery.clicks})`))
          .limit(500)
          .execute()
      : await db
          .select({
            query: sql`${gscDailyQueryCountry.query}`,
            clicks: sql`SUM(${gscDailyQueryCountry.clicks})`,
            impressions: sql`SUM(${gscDailyQueryCountry.impressions})`,
            position: sql`
            SUM(${gscDailyQueryCountry.position} * CASE WHEN ${gscDailyQueryCountry.impressions} > 0 THEN ${gscDailyQueryCountry.impressions} ELSE 1 END) * 1.0 /
            NULLIF(SUM(CASE WHEN ${gscDailyQueryCountry.impressions} > 0 THEN ${gscDailyQueryCountry.impressions} ELSE 1 END), 0)
          `,
            recentPosition: sql`
            SUM(CASE WHEN ${gscDailyQueryCountry.date} >= ${sevenDaysAgoStr} THEN ${gscDailyQueryCountry.position} * CASE WHEN ${gscDailyQueryCountry.impressions} > 0 THEN ${gscDailyQueryCountry.impressions} ELSE 1 END ELSE 0 END) * 1.0 /
            NULLIF(SUM(CASE WHEN ${gscDailyQueryCountry.date} >= ${sevenDaysAgoStr} THEN CASE WHEN ${gscDailyQueryCountry.impressions} > 0 THEN ${gscDailyQueryCountry.impressions} ELSE 1 END ELSE 0 END), 0)
          `,
            previousPosition: sql`
            SUM(CASE WHEN ${gscDailyQueryCountry.date} >= ${fourteenDaysAgoStr} AND ${gscDailyQueryCountry.date} < ${sevenDaysAgoStr} THEN ${gscDailyQueryCountry.position} * CASE WHEN ${gscDailyQueryCountry.impressions} > 0 THEN ${gscDailyQueryCountry.impressions} ELSE 1 END ELSE 0 END) * 1.0 /
            NULLIF(SUM(CASE WHEN ${gscDailyQueryCountry.date} >= ${fourteenDaysAgoStr} AND ${gscDailyQueryCountry.date} < ${sevenDaysAgoStr} THEN CASE WHEN ${gscDailyQueryCountry.impressions} > 0 THEN ${gscDailyQueryCountry.impressions} ELSE 1 END ELSE 0 END), 0)
          `,
          })
          .from(gscDailyQueryCountry)
          .where(
            and(
              inArray(gscDailyQueryCountry.projectGscPropertyId, propertyIds),
              gte(gscDailyQueryCountry.date, filters.startDate),
              lte(gscDailyQueryCountry.date, filters.endDate),
              eq(gscDailyQueryCountry.country, filters.country),
            ),
          )
          .groupBy(sql`${gscDailyQueryCountry.query}`)
          .orderBy(desc(sql`SUM(${gscDailyQueryCountry.clicks})`))
          .limit(500)
          .execute()
  ) as AggregatedQueryRow[];

  const visibleQueryTexts = Array.from(
    new Set(queryRows.map((row) => row.query)),
  );
  const queryPageRows =
    visibleQueryTexts.length > 0
      ? ((await db
          .select({
            query: sql<string>`${gscDailyQueryPage.query}`,
            pageId: sql<number | null>`MAX(${gscDailyQueryPage.pageId})`,
            pageUrl: sql<string>`${gscDailyQueryPage.pageUrl}`,
            clicks: sql`SUM(${gscDailyQueryPage.clicks})`,
            impressions: sql`SUM(${gscDailyQueryPage.impressions})`,
            position: sql`
              SUM(${gscDailyQueryPage.position} * CASE WHEN ${gscDailyQueryPage.impressions} > 0 THEN ${gscDailyQueryPage.impressions} ELSE 1 END) * 1.0 /
              NULLIF(SUM(CASE WHEN ${gscDailyQueryPage.impressions} > 0 THEN ${gscDailyQueryPage.impressions} ELSE 1 END), 0)
            `,
          })
          .from(gscDailyQueryPage)
          .where(
            and(
              inArray(gscDailyQueryPage.projectGscPropertyId, propertyIds),
              gte(gscDailyQueryPage.date, filters.startDate),
              lte(gscDailyQueryPage.date, filters.endDate),
              inArray(gscDailyQueryPage.query, visibleQueryTexts),
            ),
          )
          .groupBy(
            sql`${gscDailyQueryPage.query}`,
            sql`${gscDailyQueryPage.pageUrl}`,
          )
          .execute()) as AggregatedQueryPageRow[])
      : [];
  const rankingPageIds = queryPageRows
    .map((row) => row.pageId)
    .filter((id): id is number => typeof id === "number");
  const rankingPageUrls = Array.from(
    new Set(queryPageRows.map((row) => row.pageUrl)),
  );
  const projectPageIds = Array.from(
    new Set([...targetPageIds, ...rankingPageIds]),
  );
  const projectPageRows =
    projectPageIds.length > 0 || rankingPageUrls.length > 0
      ? await db
          .select()
          .from(projectPages)
          .where(
            and(
              eq(projectPages.projectId, project.id),
              projectPageIds.length > 0 && rankingPageUrls.length > 0
                ? or(
                    inArray(projectPages.id, projectPageIds),
                    inArray(projectPages.url, rankingPageUrls),
                  )
                : projectPageIds.length > 0
                  ? inArray(projectPages.id, projectPageIds)
                  : inArray(projectPages.url, rankingPageUrls),
            ),
          )
          .execute()
      : [];
  const projectPageById = new Map(
    projectPageRows.map((page) => [page.id, page]),
  );
  const projectPageByUrl = new Map(
    projectPageRows.map((page) => [page.url, page]),
  );
  const rankingPagesByQuery = new Map<string, KeywordTargetRankingPage[]>();

  for (const row of queryPageRows) {
    const rankingPages = rankingPagesByQuery.get(row.query) ?? [];
    const pageById =
      typeof row.pageId === "number" ? projectPageById.get(row.pageId) : null;
    const page =
      pageById ?? projectPageByUrl.get(row.pageUrl);

    rankingPages.push({
      id: page?.cuid ?? null,
      url: row.pageUrl,
      clicks: toNumber(row.clicks),
      impressions: toNumber(row.impressions),
      position: toNullableNumber(row.position),
    });
    rankingPagesByQuery.set(row.query, rankingPages);
  }

  const unassignedCountry =
    filters.country === "all"
      ? UNASSIGNED_KEYWORD_COUNTRY_ALL
      : filters.country;
  const [unassignedRow] = (await db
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
        gte(unassignedKeywordDaily.date, filters.startDate),
        lte(unassignedKeywordDaily.date, filters.endDate),
        eq(unassignedKeywordDaily.country, unassignedCountry),
      ),
    )
    .execute()) as AggregatedUnassignedKeywordRow[];

  const queries = queryRows.map((row) => {
    const clicks = toNumber(row.clicks);
    const impressions = toNumber(row.impressions);
    const position = toNumber(row.position);
    const recentAvgPosition = toNullableNumber(row.recentPosition);
    const previousAvgPosition = toNullableNumber(row.previousPosition);
    const change =
      recentAvgPosition !== null && previousAvgPosition !== null
        ? previousAvgPosition - recentAvgPosition
        : 0;

    const keywordQuery = keywordQueryByNormalizedQuery.get(
      normalizeProjectKeywordQuery(row.query),
    );
    const targetPage =
      typeof keywordQuery?.targetPageId === "number"
        ? projectPageById.get(keywordQuery.targetPageId)
        : null;
    const targetPageDto: KeywordTargetPageDto | null = targetPage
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

    return {
      id: keywordQuery?.cuid ?? row.query,
      query: row.query,
      firstSeenDate: keywordQuery?.firstSeenDate ?? null,
      lastSeenDate: keywordQuery?.lastSeenDate ?? null,
      targetPage: targetPageDto,
      targetStatus: computeKeywordTargetStatus(
        targetPageDto,
        rankingPagesByQuery.get(row.query) ?? [],
      ),
      clicks,
      impressions,
      ctr:
        impressions > 0
          ? Math.round((clicks / impressions) * 100 * 100) / 100
          : 0,
      position: Math.round(position * 100) / 100,
      change: Math.round(change * 10) / 10,
    };
  });

  const unassignedClicks = toNumber(unassignedRow?.clicks);
  const unassignedImpressions = toNumber(unassignedRow?.impressions);
  const unassignedKeywordQuery = keywordQueryByNormalizedQuery.get(
    UNASSIGNED_KEYWORD_NORMALIZED_QUERY,
  );
  const unassignedQuery =
    unassignedClicks > 0 || unassignedImpressions > 0
      ? [
          {
            id: unassignedKeywordQuery?.cuid ?? UNASSIGNED_KEYWORD_QUERY,
            query: UNASSIGNED_KEYWORD_QUERY,
            firstSeenDate:
              unassignedKeywordQuery?.firstSeenDate ??
              unassignedRow?.firstSeenDate ??
              null,
            lastSeenDate:
              unassignedKeywordQuery?.lastSeenDate ??
              unassignedRow?.lastSeenDate ??
              null,
            targetPage: null,
            targetStatus: "unset",
            clicks: unassignedClicks,
            impressions: unassignedImpressions,
            ctr:
              unassignedImpressions > 0
                ? Math.round(
                    (unassignedClicks / unassignedImpressions) * 10000,
                  ) / 100
                : 0,
            position: null,
            change: null,
            isSynthetic: true,
          },
        ]
      : [];

  return {
    queries: [...queries, ...unassignedQuery]
      .sort((a, b) => b.clicks - a.clicks)
      .slice(0, 500),
  };
});
