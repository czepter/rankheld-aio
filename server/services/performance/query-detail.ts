import * as gscDailyQueryRepo from "#server/repositories/gsc-daily-query.repo";
import * as gscPropertyRepo from "#server/repositories/gsc-property.repo";
import * as keywordQueryRepo from "#server/repositories/keyword-query.repo";
import * as pageRepo from "#server/repositories/page.repo";
import * as unassignedKeywordDailyRepo from "#server/repositories/unassigned-keyword-daily.repo";
import * as unassignedKeywordPageDailyRepo from "#server/repositories/unassigned-keyword-page-daily.repo";
import { computeKeywordTargetStatus } from "#server/services/performance/target-pages";
import { requireProjectAccess } from "#server/services/projects/access";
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
 * deliberately freezes: the unassigned-keyword branch's `trend[].clicks`
 * comes back as a string.
 *
 * The ranking-page attribution is NOT country-filtered, and cannot be:
 * `gsc_daily_query_page` has no `country` column and there is no
 * country-scoped variant of it — GSC's query x page x country cross-section
 * is never synced (`gsc_daily_query_country` is query x country with no page,
 * `gsc_daily_page_country` is page x country with no query). Adding a
 * predicate is therefore not possible; the missing dimension would have to be
 * synced first, which is a separate, costed decision.
 *
 * What was fixable is the lie. The response now reports
 * `pageAttributionCountryScope: "all"` alongside the requested country, so a
 * screen showing a country-filtered trend next to all-country page
 * attribution can say so instead of presenting the two as one view
 * (spec 6.3 finding 3).
 *
 * Imports the pure `computeKeywordTargetStatus` helper from
 * server/services/performance/target-pages.ts (sub-project 3, Task 6).
 *
 * Throws `ServiceError(404)` (via `requireProjectAccess`) when the project
 * does not exist or is not owned by this user.
 */
export async function getProjectQueryDetail(
  userId: string,
  projectCuid: string,
  keywordQueryId: string,
  filters: ProjectPerformanceRequestFilters,
) {
  const comparisonFilters = getProjectPerformanceComparisonDateRange(filters);
  const project = await requireProjectAccess(
    userId,
    projectCuid,
    "project.read",
  );

  const propertyRows = await gscPropertyRepo.findByProjectIds([project.id]);
  const propertyIds = propertyRows.map((p) => p.id);

  if (propertyIds.length === 0) {
    return {
      keywordQuery: null,
      query: decodeRouteParam(keywordQueryId),
      targetStatus: "unset",
      // Also non-optional on the client, so this branch has to carry them
      // too — there are no pages to scope, but an absent field is a contract
      // violation rather than an empty one.
      pageAttributionCountryScope: "all" as const,
      requestedCountry: filters.country,
      ...aggregateProjectQueryDetail([], [], []),
    };
  }

  const rawQueryText = decodeRouteParam(keywordQueryId);
  const normalizedRawQuery = normalizeProjectKeywordQuery(rawQueryText);
  const normalizedLookupQueries =
    rawQueryText === UNASSIGNED_KEYWORD_QUERY
      ? [UNASSIGNED_KEYWORD_NORMALIZED_QUERY, normalizedRawQuery]
      : [normalizedRawQuery];
  const keywordQueryRows = await keywordQueryRepo.findByCuidOrNormalizedQueries(
    project.id,
    {
      cuid: keywordQueryId,
      normalizedQueries: normalizedLookupQueries,
    },
  );
  const unassignedKeywordQuery = keywordQueryRows.find(
    (row) => row.normalizedQuery === UNASSIGNED_KEYWORD_NORMALIZED_QUERY,
  );
  const keywordQuery =
    keywordQueryRows.find((row) => row.cuid === keywordQueryId) ??
    (rawQueryText === UNASSIGNED_KEYWORD_QUERY
      ? unassignedKeywordQuery
      : undefined) ??
    keywordQueryRows.find((row) => row.normalizedQuery === normalizedRawQuery);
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
    // No cast: `UnassignedKeywordDailyClicksTrendRow` is `{date: string;
    // clicks: number}` since spec 6.3 finding 4, so this assignment is
    // type-checked. It used to be `as unknown as`, which is how a `clicks`
    // that postgres-js handed back as the STRING "8" reached `trend[]` typed
    // as a number.
    const trendRows: DailyProjectQueryTrendRow[] =
      await unassignedKeywordDailyRepo.dailyClicksTrendByDateRange(
        propertyIds,
        filters.startDate,
        filters.endDate,
        country,
      );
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
            subtractDaysIso(filters.startDate, HISTORICAL_PAGE_LOOKBACK_DAYS),
            filters.startDate,
          )) as unknown as HistoricalProjectQueryPageRow[])
        : [];
    const comparisonTrendRows: DailyProjectQueryTrendRow[] =
      await unassignedKeywordDailyRepo.dailyClicksTrendByDateRange(
        propertyIds,
        comparisonFilters.startDate,
        comparisonFilters.endDate,
        country,
      );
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
      // Same two fields the main branch returns, and for the same reason.
      // They are declared non-optional by the client's QueryDetailData, and
      // `pageAttributionIgnoresCountry` — the banner telling the user the
      // ranked-pages table does not honour their country filter — is computed
      // from both. Omitting them here left that banner permanently off on the
      // unassigned-keyword page, which is the one place it matters most: this
      // branch fetches no page rows AT ALL unless the country is "all" (see
      // `pageRows` above), so a country-filtered view shows an empty
      // ranked-pages table with nothing saying why.
      pageAttributionCountryScope: "all" as const,
      requestedCountry: filters.country,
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
    // Always "all" — see this function's doc comment. Paired with the
    // requested country so a caller can tell whether the two halves of the
    // response actually cover the same data.
    pageAttributionCountryScope: "all" as const,
    requestedCountry: filters.country,
    ...detail,
  };
}
