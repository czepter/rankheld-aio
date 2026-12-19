import * as bingQueryWeeklyRepo from "#server/repositories/bing-query-weekly.repo";
import * as keywordQueryRepo from "#server/repositories/keyword-query.repo";
import * as pageRepo from "#server/repositories/page.repo";
import {
  wholeWeekAnchorBounds,
  type WeekSummary,
} from "#server/services/bing/aggregate";
import {
  excludedReason,
  listQueriesIn,
  loadContext,
  loadWeeks,
  NO_WEEKS,
  toWeeks,
} from "#server/services/bing/read";
import { loadBrandSpec } from "#server/services/gsc/brand";
import { computeKeywordTargetStatus } from "#server/services/performance/target-pages";
import {
  getProjectQueries,
  type ProjectQueriesResult,
} from "#server/services/performance/queries-list";
import {
  getProjectPerformanceComparisonDateRange,
  type ProjectPerformanceRequestFilters,
} from "#server/utils/project-performance-filters";
import type { SearchPerformanceBingMeta } from "~~/shared/types/search-performance";
import { classifyBrand } from "~~/shared/utils/brand-match";
import { normalizeProjectKeywordQuery } from "~~/shared/utils/keyword-query-normalize";
import type { SearchPerformanceSource } from "~~/shared/utils/search-performance-sources";

import {
  mergeQueryLists,
  type CombinedQueryRow,
  type PreviousSide,
} from "./merge";

export type CombinedQueriesResult = ProjectQueriesResult & {
  bing?: SearchPerformanceBingMeta;
};

export const NO_BING: SearchPerformanceBingMeta = {
  connected: false,
  reauthRequired: false,
  excludedReason: null,
  weeks: null,
};

function previousOf(
  rows: readonly { query: string; impressions: number; position: unknown }[],
  position: (row: { position: unknown }) => number | null,
): Map<string, PreviousSide> {
  return new Map(
    rows.map((row) => [
      normalizeProjectKeywordQuery(row.query),
      { impressions: row.impressions, position: position(row) },
    ]),
  );
}

const asPosition = (row: { position: unknown }) =>
  typeof row.position === "number" ? row.position : null;

/**
 * GET /api/projects/[cuid]/search-performance/queries. `google` is the
 * Search Console list unchanged; `bing` and `all` read Bing's weekly queries
 * over the whole weeks of the period and, for `all`, add them to Google's per
 * normalized query.
 */
export async function getSearchPerformanceQueries(
  userId: string,
  projectCuid: string,
  filters: ProjectPerformanceRequestFilters,
  source: SearchPerformanceSource,
): Promise<CombinedQueriesResult> {
  if (source === "google") {
    return getProjectQueries(userId, projectCuid, filters);
  }

  const context = await loadContext(userId, projectCuid);
  const googleOnly = async (bing: SearchPerformanceBingMeta) => ({
    ...(source === "all"
      ? await getProjectQueries(userId, projectCuid, filters)
      : { queries: [] }),
    bing,
  });
  if (!context) return googleOnly(NO_BING);

  const base = {
    connected: true,
    reauthRequired: context.reauthRequired,
  };
  const excluded = excludedReason(filters, { brandCapable: true });
  if (excluded) {
    return googleOnly({
      ...base,
      excludedReason: excluded,
      weeks: NO_WEEKS,
    });
  }

  const siteId = context.site.id;
  const bounds = wholeWeekAnchorBounds(filters.startDate, filters.endDate);
  const weeks: WeekSummary = await loadWeeks(
    siteId,
    filters.startDate,
    filters.endDate,
  );
  const meta: SearchPerformanceBingMeta = {
    ...base,
    excludedReason: null,
    weeks: toWeeks(weeks),
  };
  if (!bounds) return googleOnly(meta);

  const comparison = getProjectPerformanceComparisonDateRange(filters);
  const compareBounds = wholeWeekAnchorBounds(
    comparison.startDate,
    comparison.endDate,
  );

  let bingRows = await listQueriesIn(siteId, bounds);
  if (filters.brand && filters.brand !== "all") {
    const { spec } = await loadBrandSpec(context.project.id);
    const segment = filters.brand === "branded" ? "brand" : "non_brand";
    bingRows = bingRows.filter(
      (row) => classifyBrand(row.query, spec) === segment,
    );
  }

  const includeGoogle = source === "all";
  const [google, googlePreviousList, bingPreviousRows, firstSeen, coverage] =
    await Promise.all([
      includeGoogle
        ? getProjectQueries(userId, projectCuid, filters)
        : Promise.resolve({ queries: [] }),
      includeGoogle
        ? getProjectQueries(userId, projectCuid, {
            ...filters,
            startDate: comparison.startDate,
            endDate: comparison.endDate,
          })
        : Promise.resolve({ queries: [] }),
      compareBounds && bingRows.length > 0
        ? listQueriesIn(siteId, compareBounds)
        : Promise.resolve([]),
      bingQueryWeeklyRepo.firstSeenPeriods(
        siteId,
        bingRows.map((row) => row.query),
      ),
      bingQueryWeeklyRepo.coverage(siteId),
    ]);

  const keywordQueryRows = await keywordQueryRepo.listByProjectId(
    context.project.id,
  );
  const keywordByKey = new Map(
    keywordQueryRows.map((row) => [row.normalizedQuery, row]),
  );
  const targetIds = keywordQueryRows
    .map((row) => row.targetPageId)
    .filter((id): id is number => typeof id === "number");
  const targetPages =
    targetIds.length > 0
      ? await pageRepo.findByProjectAndIdentifiers(
          context.project.id,
          targetIds,
          [],
        )
      : [];
  const targetPageById = new Map(targetPages.map((page) => [page.id, page]));

  const merged = mergeQueryLists({
    google: google.queries as CombinedQueryRow[],
    googlePrevious: previousOf(
      googlePreviousList.queries as {
        query: string;
        impressions: number;
        position: unknown;
      }[],
      asPosition,
    ),
    bing: bingRows.map((row) => ({
      query: row.query,
      clicks: row.clicks,
      impressions: row.impressions,
      impressionPosition: row.impressionPosition,
      firstSeen: firstSeen.get(row.query) ?? row.firstPeriod,
      lastSeen: row.lastPeriod,
    })),
    bingPrevious: previousOf(
      bingPreviousRows.map((row) => ({
        query: row.query,
        impressions: row.impressions,
        position: row.impressionPosition,
      })),
      asPosition,
    ),
    bingHasEarlier:
      coverage.firstPeriod !== null && coverage.firstPeriod < bounds.from,
    startDate: filters.startDate,
    describeBingOnly: (query, key) => {
      const keywordQuery = keywordByKey.get(key);
      const targetPage =
        typeof keywordQuery?.targetPageId === "number"
          ? targetPageById.get(keywordQuery.targetPageId)
          : null;
      const targetPageDto = targetPage
        ? { id: targetPage.cuid, url: targetPage.url }
        : keywordQuery?.targetPageUrl
          ? { id: null, url: keywordQuery.targetPageUrl }
          : null;
      return {
        id: keywordQuery?.cuid ?? query,
        firstSeenDate: keywordQuery?.firstSeenDate ?? null,
        lastSeenDate: keywordQuery?.lastSeenDate ?? null,
        targetPage: targetPageDto,
        targetStatus: computeKeywordTargetStatus(targetPageDto, []),
      };
    },
  });

  return { queries: merged, bing: meta };
}
