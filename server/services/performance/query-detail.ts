import * as gscDailyQueryRepo from "#server/repositories/gsc-daily-query.repo";
import * as gscPropertyRepo from "#server/repositories/gsc-property.repo";
import * as keywordQueryRepo from "#server/repositories/keyword-query.repo";
import * as pageRepo from "#server/repositories/page.repo";
import * as unassignedKeywordDailyRepo from "#server/repositories/unassigned-keyword-daily.repo";
import * as unassignedKeywordPageDailyRepo from "#server/repositories/unassigned-keyword-page-daily.repo";
import { requireOwnedProject } from "#server/services/projects/ownership";
import { computeKeywordTargetStatus } from "#server/utils/project-keyword-target-pages";
import {
  HISTORICAL_PAGE_LOOKBACK_DAYS,
  subtractDaysIso,
} from "#server/utils/date-window";
import {
  aggregateProjectQueryDetail,
  type DailyProjectQueryTrendRow,
  type HistoricalProjectQueryPageRow,
} from "#server/utils/project-query-detail";
import type {
  DailyProjectPageRow,
  ProjectPageIdentity,
} from "#server/utils/project-pages";
import {
  getProjectPerformanceComparisonDateRange,
  type ProjectPerformanceRequestFilters,
} from "#server/utils/project-performance-filters";
import { normalizeProjectKeywordQuery } from "~~/shared/utils/keyword-query-normalize";
import {
  UNASSIGNED_KEYWORD_COUNTRY_ALL,
  UNASSIGNED_KEYWORD_NORMALIZED_QUERY,
  UNASSIGNED_KEYWORD_QUERY,
} from "~~/shared/utils/project-unassigned-keyword";

function decodeRouteParam(value: string) {
  try {
    return decodeURIComponent(value);
  } catch {
    return value;
  }
}

/**
 * Domain-level single-query detail (trend, ranking-page attribution,
 * keyword-target status, and the synthetic unassigned-keyword branch), ready
 * for an adapter to serialize. Moved from
 * server/api/projects/[cuid]/queries/[query].get.ts with database calls
 * routed through repositories; the aggregation logic itself is unchanged —
 * including its known bugs, which the endpoint's characterization snapshot
 * deliberately freezes: the ranking-page attribution query has no country
 * predicate, and the unassigned-keyword branch's `trend[].clicks` comes back
 * as a string.
 *
 * Still imports `computeKeywordTargetStatus` from
 * server/utils/project-keyword-target-pages.ts, which itself queries the
 * database directly — that module belongs to a different sub-project of the
 * service-layer migration and is left as-is here.
 *
 * Throws `ServiceError(404)` (via `requireOwnedProject`) when the project
 * does not exist or is not owned by this user.
 */
export async function getProjectQueryDetail(
  userId: string,
  projectCuid: string,
  keywordQueryId: string,
  filters: ProjectPerformanceRequestFilters,
) {
  const comparisonFilters = getProjectPerformanceComparisonDateRange(filters);
  const project = await requireOwnedProject(userId, projectCuid);

  const propertyRows = await gscPropertyRepo.findByProjectIds([project.id]);
  const propertyIds = propertyRows.map((p) => p.id);

  if (propertyIds.length === 0) {
    return {
      keywordQuery: null,
      query: decodeRouteParam(keywordQueryId),
      targetStatus: "unset",
      ...aggregateProjectQueryDetail([], [], []),
    };
  }

  const keywordQueryRows = await keywordQueryRepo.listByProjectId(project.id);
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

  const pageIdentityRows = await pageRepo.listByProjectId(project.id);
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
    const trendRows = (await unassignedKeywordDailyRepo.dailyClicksTrendByDateRange(
      propertyIds,
      filters.startDate,
      filters.endDate,
      country,
    )) as unknown as DailyProjectQueryTrendRow[];
    const pageRows =
      filters.country === "all"
        ? ((await unassignedKeywordPageDailyRepo.aggregatedByDateRange(
            propertyIds,
            filters.startDate,
            filters.endDate,
          )) as unknown as DailyProjectPageRow[])
        : [];
    const historicalPageRows =
      filters.country === "all"
        ? ((await unassignedKeywordPageDailyRepo.historicalByDateRange(
            propertyIds,
            subtractDaysIso(
              filters.startDate,
              HISTORICAL_PAGE_LOOKBACK_DAYS,
            ),
            filters.startDate,
          )) as unknown as HistoricalProjectQueryPageRow[])
        : [];
    const comparisonTrendRows =
      (await unassignedKeywordDailyRepo.dailyClicksTrendByDateRange(
        propertyIds,
        comparisonFilters.startDate,
        comparisonFilters.endDate,
        country,
      )) as unknown as DailyProjectQueryTrendRow[];
    const comparisonPageRows =
      filters.country === "all"
        ? ((await unassignedKeywordPageDailyRepo.aggregatedByDateRange(
            propertyIds,
            comparisonFilters.startDate,
            comparisonFilters.endDate,
          )) as unknown as DailyProjectPageRow[])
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

  const trendRows = await gscDailyQueryRepo.queryDetailTrendRows(
    propertyIds,
    filters.startDate,
    filters.endDate,
    queryText,
    filters.country,
  );

  const pageRows = await gscDailyQueryRepo.queryDetailPageRows(
    propertyIds,
    filters.startDate,
    filters.endDate,
    queryText,
  );

  const comparisonTrendRows = await gscDailyQueryRepo.queryDetailTrendRows(
    propertyIds,
    comparisonFilters.startDate,
    comparisonFilters.endDate,
    queryText,
    filters.country,
  );

  const comparisonPageRows = await gscDailyQueryRepo.queryDetailPageRows(
    propertyIds,
    comparisonFilters.startDate,
    comparisonFilters.endDate,
    queryText,
  );

  const historicalPageRows =
    await gscDailyQueryRepo.queryDetailHistoricalPageRows(
      propertyIds,
      subtractDaysIso(filters.startDate, HISTORICAL_PAGE_LOOKBACK_DAYS),
      filters.startDate,
      queryText,
    );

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
}
