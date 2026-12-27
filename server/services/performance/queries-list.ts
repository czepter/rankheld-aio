import type { Actor } from "#server/services/context";
import * as gscDailyQueryRepo from "#server/repositories/gsc-daily-query.repo";
import * as gscPropertyRepo from "#server/repositories/gsc-property.repo";
import * as keywordQueryRepo from "#server/repositories/keyword-query.repo";
import * as pageRepo from "#server/repositories/page.repo";
import * as unassignedKeywordDailyRepo from "#server/repositories/unassigned-keyword-daily.repo";
import { computeKeywordTargetStatus } from "#server/services/performance/target-pages";
import { resolveBrandScope } from "#server/services/gsc/brand";
import { requireProjectAccess } from "#server/services/projects/access";
import type { ProjectPerformanceRequestFilters } from "#server/utils/project-performance-filters";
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

function toNumber(value: unknown): number {
  const number = Number(value ?? 0);
  return Number.isFinite(number) ? number : 0;
}

function toNullableNumber(value: unknown): number | null {
  if (value === null || value === undefined) return null;
  const number = Number(value);
  return Number.isFinite(number) ? number : null;
}

export type ProjectQueriesResult = {
  queries: unknown[];
};

/**
 * Domain-level project queries list (per-query clicks/impressions/position,
 * recent-vs-previous position deltas, keyword-target status, and the
 * synthetic unassigned-keyword row), ready for an adapter to serialize.
 * Moved from server/api/projects/[cuid]/queries.get.ts with database calls
 * routed through repositories; the aggregation logic itself is unchanged.
 *
 * Imports the pure `computeKeywordTargetStatus` helper from
 * server/services/performance/target-pages.ts (sub-project 3, Task 6).
 *
 * Throws `ServiceError(404)` (via `requireProjectAccess`) when the project
 * does not exist or is not owned by this user.
 */
export async function getProjectQueries(
  userId: Actor,
  projectCuid: string,
  filters: ProjectPerformanceRequestFilters,
  options: { limit?: number } = {},
): Promise<ProjectQueriesResult> {
  const limit = options.limit ?? 500;
  const project = await requireProjectAccess(
    userId,
    projectCuid,
    "project.read",
  );

  const propertyRows = await gscPropertyRepo.findByProjectIds([project.id]);
  const propertyIds = propertyRows.map((p) => p.id);

  if (propertyIds.length === 0) {
    return { queries: [] };
  }

  const now = new Date();

  const sevenDaysAgo = new Date(now);
  sevenDaysAgo.setDate(now.getDate() - 7);
  const sevenDaysAgoStr = sevenDaysAgo.toISOString().split("T")[0] as string;

  const fourteenDaysAgo = new Date(now);
  fourteenDaysAgo.setDate(now.getDate() - 14);
  const fourteenDaysAgoStr = fourteenDaysAgo
    .toISOString()
    .split("T")[0] as string;

  // The cap of 500 is taken after the brand filter, so "non-brand" lists the
  // top 500 non-brand queries.
  const brandScope = await resolveBrandScope(project.id, filters.brand);

  const queryRows = (await gscDailyQueryRepo.aggregatedQueriesByDateRange(
    propertyIds,
    filters.startDate,
    filters.endDate,
    filters.country,
    sevenDaysAgoStr,
    fourteenDaysAgoStr,
    brandScope,
    limit,
  )) as AggregatedQueryRow[];

  const visibleQueryTexts = Array.from(
    new Set(queryRows.map((row) => row.query)),
  );
  const visibleNormalizedQueries = Array.from(
    new Set(queryRows.map((row) => normalizeProjectKeywordQuery(row.query))),
  );
  const [queryPageRows, historyStart, keywordQueryRows] = await Promise.all([
    gscDailyQueryRepo.aggregatedQueryPagesByQueries(
      propertyIds,
      filters.startDate,
      filters.endDate,
      visibleQueryTexts,
    ) as Promise<AggregatedQueryPageRow[]>,
    keywordQueryRepo.earliestFirstSeenDate(project.id),
    keywordQueryRepo.listByNormalizedQueries(project.id, [
      ...visibleNormalizedQueries,
      UNASSIGNED_KEYWORD_NORMALIZED_QUERY,
    ]),
  ]);
  const keywordQueryByNormalizedQuery = new Map(
    keywordQueryRows.map((row) => [row.normalizedQuery, row]),
  );
  const targetPageIds = keywordQueryRows
    .map((row) => row.targetPageId)
    .filter((id): id is number => typeof id === "number");

  const rankingPageIds = queryPageRows
    .map((row) => row.pageId)
    .filter((id): id is number => typeof id === "number");
  const rankingPageUrls = Array.from(
    new Set(queryPageRows.map((row) => row.pageUrl)),
  );
  const projectPageIds = Array.from(
    new Set([...targetPageIds, ...rankingPageIds]),
  );

  const projectPageRows = await pageRepo.findByProjectAndIdentifiers(
    project.id,
    projectPageIds,
    rankingPageUrls,
  );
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
    const page = pageById ?? projectPageByUrl.get(row.pageUrl);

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
  // The "not assigned" row has no query text, so a brand filter cannot place
  // it on either side; it is left out then.
  const unassignedRow = brandScope
    ? null
    : await unassignedKeywordDailyRepo.sumWithSeenRangeByDateRange(
        propertyIds,
        filters.startDate,
        filters.endDate,
        unassignedCountry,
      );

  /* Without data from before the period, "first seen in it" says nothing:
     every query would count as new. */
  const hasEarlierData =
    historyStart !== null && historyStart < filters.startDate;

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
      isNew:
        hasEarlierData &&
        (keywordQuery?.firstSeenDate ?? "") >= filters.startDate,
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
      .slice(0, limit),
  };
}
