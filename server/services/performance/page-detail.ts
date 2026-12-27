import * as cwvRunRepo from "#server/repositories/cwv-run.repo";
import * as gscDailyPageRepo from "#server/repositories/gsc-daily-page.repo";
import * as gscDailyQueryRepo from "#server/repositories/gsc-daily-query.repo";
import * as gscPropertyRepo from "#server/repositories/gsc-property.repo";
import * as keywordQueryRepo from "#server/repositories/keyword-query.repo";
import * as pageRepo from "#server/repositories/page.repo";
import * as unassignedKeywordPageDailyRepo from "#server/repositories/unassigned-keyword-page-daily.repo";
import { getPageGoogleIndex } from "./google-index";
import {
  getClsStatus,
  getInpStatus,
  getLcpStatus,
} from "#server/services/cwv/report";
import { getPageAnalytics } from "#server/services/analytics/read";
import { ServiceError } from "#server/services/errors";
import { requireProjectAccess } from "#server/services/projects/access";
import { projectDomain } from "#server/services/serp/constants";
import { listTrackedKeywordDtos } from "#server/services/serp/list";
import {
  aggregateProjectPageDetail,
  buildProjectPageStatus,
  type DailyProjectPageQueryRow,
  type DailyProjectPageTrendRow,
  type ProjectPageStatusEventRow,
} from "#server/utils/project-page-detail";
import {
  classifyProjectPageLifecycle,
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
 * Throws `ServiceError(404)` (via `requireProjectAccess`, and directly when
 * `slug` does not match any page cuid for this project).
 */
export async function getProjectPageDetail(
  userId: string,
  projectCuid: string,
  slug: string,
  filters: ProjectPerformanceRequestFilters,
) {
  const comparisonFilters = getProjectPerformanceComparisonDateRange(filters);
  const project = await requireProjectAccess(
    userId,
    projectCuid,
    "project.read",
  );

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

  const cwvRows =
    await cwvRunRepo.listByProjectAndPageIdOrderedByCapturedAtDesc(
      project.id,
      canonicalPageRecord.id,
    );
  const latestCwvRun = cwvRows[0] ?? null;
  const cwv = latestCwvRun
    ? {
        lcp:
          latestCwvRun.lcp != null
            ? {
                value: Math.round(latestCwvRun.lcp * 100) / 100,
                status: getLcpStatus(latestCwvRun.lcp),
              }
            : null,
        inp:
          latestCwvRun.inp != null
            ? {
                value: Math.round(latestCwvRun.inp),
                status: getInpStatus(latestCwvRun.inp),
              }
            : null,
        cls:
          latestCwvRun.cls != null
            ? {
                value: Math.round(latestCwvRun.cls * 1000) / 1000,
                status: getClsStatus(latestCwvRun.cls),
              }
            : null,
        capturedAt: latestCwvRun.capturedAt.toISOString(),
        device: latestCwvRun.device,
      }
    : null;

  const domain = projectDomain(project.rootUrl);
  const allTrackedKeywords = await listTrackedKeywordDtos(project.id, domain);
  const serpKeywords = allTrackedKeywords
    .filter(
      (keyword) =>
        (keyword.rankingUrl &&
          equivalentPageUrls.includes(keyword.rankingUrl)) ||
        (keyword.targetPageUrl &&
          equivalentPageUrls.includes(keyword.targetPageUrl)),
    )
    .map((keyword) => ({
      id: keyword.id,
      keyword: keyword.keyword,
      position: keyword.position,
      change: keyword.change,
      rankingUrl: keyword.rankingUrl,
      targetPageUrl: keyword.targetPageUrl,
    }))
    .sort((a, b) => (a.position ?? Infinity) - (b.position ?? Infinity));

  const sitemapMembership = await pageRepo.findLatestSitemapMembership(
    project.id,
    equivalentPageUrls,
  );
  const discoveredVia = sitemapMembership?.sitemapId ?? null;
  const lifecycleState = classifyProjectPageLifecycle(
    canonicalPageRecord.statusCode,
    sitemapMembership !== undefined,
  );

  const statusEventRows = await pageRepo.findRecentStatusEvents(
    project.id,
    canonicalPageRecord.id,
  );
  const typedStatusEventRows: ProjectPageStatusEventRow[] = statusEventRows.map(
    (event) => ({
      capturedAt: event.capturedAt,
      statusCode: event.statusCode,
      finalStatusCode: event.finalStatusCode,
      redirectCount: event.redirectCount,
      xRobotsTag: event.xRobotsTag,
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
      finalStatusCode: canonicalPageRecord.finalStatusCode,
      redirectCount: canonicalPageRecord.redirectCount,
      xRobotsTag: canonicalPageRecord.xRobotsTag,
      lastStatusCheckAt: canonicalPageRecord.lastStatusCheckAt,
    },
    discoveredVia,
    typedStatusEventRows,
  );

  const googleIndex = await getPageGoogleIndex(canonicalPageRecord);

  // "Nach dem Klick": organic landing page numbers from the analytics archive;
  // null without an analytics property. Never a live call.
  const analytics = await getPageAnalytics({
    projectId: project.id,
    pageIds: equivalentPageIds,
    range: { startDate: filters.startDate, endDate: filters.endDate },
    comparisonRange: {
      startDate: comparisonFilters.startDate,
      endDate: comparisonFilters.endDate,
    },
  });

  const propertyRows = await gscPropertyRepo.findByProjectIds([project.id]);
  const propertyIds = propertyRows.map((p) => p.id);

  if (propertyIds.length === 0) {
    const detail = aggregateProjectPageDetail([], [], [], []);

    return {
      ...detail,
      cwv,
      googleIndex,
      serpKeywords,
      analytics,
      page: {
        id: canonicalPage.cuid,
        url: canonicalPage.url,
        lifecycleState,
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
  const normalizedDetailQueries = detail.queries.map((query) =>
    query.query === UNASSIGNED_KEYWORD_QUERY
      ? UNASSIGNED_KEYWORD_NORMALIZED_QUERY
      : normalizeProjectKeywordQuery(query.query),
  );
  const keywordQueryRows = normalizedDetailQueries.length
    ? await keywordQueryRepo.listByNormalizedQueries(
        project.id,
        normalizedDetailQueries,
      )
    : [];
  const keywordQueryByNormalizedQuery = new Map(
    keywordQueryRows.map((row) => [row.normalizedQuery, row]),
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
    cwv,
    googleIndex,
    serpKeywords,
    analytics,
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
