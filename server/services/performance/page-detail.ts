import * as gscDailyPageRepo from "#server/repositories/gsc-daily-page.repo";
import * as gscDailyQueryRepo from "#server/repositories/gsc-daily-query.repo";
import * as gscPropertyRepo from "#server/repositories/gsc-property.repo";
import * as keywordQueryRepo from "#server/repositories/keyword-query.repo";
import * as pageRepo from "#server/repositories/page.repo";
import * as unassignedKeywordPageDailyRepo from "#server/repositories/unassigned-keyword-page-daily.repo";
import { ServiceError } from "#server/services/errors";
import { requireOwnedProject } from "#server/services/projects/ownership";
import {
  aggregateProjectPageDetail,
  buildProjectPageStatus,
  type DailyProjectPageQueryRow,
  type DailyProjectPageTrendRow,
  type ProjectPageStatusEventRow,
} from "#server/utils/project-page-detail";
import {
  resolveCanonicalProjectPageIdentity,
  resolveEquivalentProjectPageIdentities,
} from "#server/utils/project-pages";
import {
  getProjectPerformanceComparisonDateRange,
  type ProjectPerformanceRequestFilters,
} from "#server/utils/project-performance-filters";
import { normalizeProjectKeywordQuery } from "~~/shared/utils/keyword-query-normalize";
import {
  UNASSIGNED_KEYWORD_NORMALIZED_QUERY,
  UNASSIGNED_KEYWORD_QUERY,
} from "~~/shared/utils/project-unassigned-keyword";

/**
 * Domain-level single-page detail (trend, top-query attribution including
 * the synthetic unassigned-keyword bucket, sitemap-membership/status
 * history), ready for an adapter to serialize. Moved from
 * server/api/projects/[cuid]/pages/[slug].get.ts with database calls routed
 * through repositories; the aggregation logic itself is unchanged —
 * The query attribution is NOT country-filtered, and cannot be:
 * `gsc_daily_query_page` has no `country` column and there is no
 * country-scoped variant of it — GSC's query x page x country cross-section
 * is never synced. So a requested country filter narrows the page's own trend
 * metrics but not which queries/clicks attribute to it, and adding a
 * predicate is not an option; the missing dimension would have to be synced
 * first, which is a separate, costed decision.
 *
 * What was fixable is the lie. The response reports
 * `queryAttributionCountryScope: "all"` alongside the requested country, so
 * the screen can say the two halves cover different data instead of
 * presenting them as one view (spec 6.3 finding 3).
 *
 * Throws `ServiceError(404)` (via `requireOwnedProject`, and directly when
 * `slug` does not match any page cuid for this project).
 */
export async function getProjectPageDetail(
  userId: string,
  projectCuid: string,
  slug: string,
  filters: ProjectPerformanceRequestFilters,
) {
  const comparisonFilters = getProjectPerformanceComparisonDateRange(filters);
  const project = await requireOwnedProject(userId, projectCuid);

  const pageRows = await pageRepo.listByProjectId(project.id);
  const pageIdentities = pageRows.map((row) => ({
    id: row.id,
    cuid: row.cuid,
    url: row.url,
    canonicalUrl: row.canonicalUrl,
    statusCode: row.statusCode,
  }));
  const pageRecord = pageRows.find((row) => row.cuid === slug);

  if (!pageRecord) {
    throw new ServiceError(404, "Page not found");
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
    pageRows.find((row) => row.id === canonicalPage.id) ?? pageRecord;
  const equivalentPageIds = equivalentPages.map((row) => row.id);
  const equivalentPageUrls = equivalentPages.map((row) => row.url);

  const sitemapMembership = await pageRepo.findLatestSitemapMembership(
    project.id,
    equivalentPageUrls,
  );
  const discoveredVia = sitemapMembership?.sitemapId ?? null;

  const statusEventRows = await pageRepo.findRecentStatusEvents(
    project.id,
    canonicalPageRecord.id,
  );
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

  const propertyRows = await gscPropertyRepo.findByProjectIds([project.id]);
  const propertyIds = propertyRows.map((p) => p.id);
  const keywordQueryRows = await keywordQueryRepo.listByProjectId(project.id);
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

  const trendRows = await gscDailyPageRepo.pageDetailTrendRows(
    propertyIds,
    filters.startDate,
    filters.endDate,
    equivalentPageIds,
    equivalentPageUrls,
    filters.country,
  );

  const queryRows = await gscDailyQueryRepo.queryPageRowsByPages(
    propertyIds,
    filters.startDate,
    filters.endDate,
    equivalentPageIds,
    equivalentPageUrls,
  );
  const unassignedQueryRows =
    filters.country === "all"
      ? (
          await unassignedKeywordPageDailyRepo.rowsByPages(
            propertyIds,
            filters.startDate,
            filters.endDate,
            equivalentPageIds,
            equivalentPageUrls,
          )
        ).map((row) => ({ ...row, query: UNASSIGNED_KEYWORD_QUERY }))
      : [];

  const comparisonTrendRows = await gscDailyPageRepo.pageDetailTrendRows(
    propertyIds,
    comparisonFilters.startDate,
    comparisonFilters.endDate,
    equivalentPageIds,
    equivalentPageUrls,
    filters.country,
  );
  const comparisonQueryRows = await gscDailyQueryRepo.queryPageRowsByPages(
    propertyIds,
    comparisonFilters.startDate,
    comparisonFilters.endDate,
    equivalentPageIds,
    equivalentPageUrls,
  );
  const comparisonUnassignedQueryRows =
    filters.country === "all"
      ? (
          await unassignedKeywordPageDailyRepo.rowsByPages(
            propertyIds,
            comparisonFilters.startDate,
            comparisonFilters.endDate,
            equivalentPageIds,
            equivalentPageUrls,
          )
        ).map((row) => ({ ...row, query: UNASSIGNED_KEYWORD_QUERY }))
      : [];

  const detail = aggregateProjectPageDetail(
    trendRows as unknown as DailyProjectPageTrendRow[],
    [
      ...(queryRows as unknown as DailyProjectPageQueryRow[]),
      ...(unassignedQueryRows as unknown as DailyProjectPageQueryRow[]),
    ],
    comparisonTrendRows as unknown as DailyProjectPageTrendRow[],
    [
      ...(comparisonQueryRows as unknown as DailyProjectPageQueryRow[]),
      ...(comparisonUnassignedQueryRows as unknown as DailyProjectPageQueryRow[]),
    ],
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
    // Always "all" — see this function's doc comment.
    queryAttributionCountryScope: "all" as const,
    requestedCountry: filters.country,
    page: {
      id: canonicalPage.cuid,
      url: canonicalPage.url,
      ...pageStatus,
    },
  };
}
