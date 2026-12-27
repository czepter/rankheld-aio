import type { Actor } from "#server/services/context";
import * as bingQueryWeeklyRepo from "#server/repositories/bing-query-weekly.repo";
import * as keywordQueryRepo from "#server/repositories/keyword-query.repo";
import * as pageRepo from "#server/repositories/page.repo";
import {
  wholeWeekAnchorBounds,
  type WeekSummary,
} from "#server/services/bing/aggregate";
import {
  COMBINED_ROW_CAP,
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
import type { ProjectPerformanceRequestFilters } from "#server/utils/project-performance-filters";
import type { SearchPerformanceBingMeta } from "~~/shared/types/search-performance";
import { classifyBrand } from "~~/shared/utils/brand-match";
import { normalizeProjectKeywordQuery } from "~~/shared/utils/keyword-query-normalize";
import type { SearchPerformanceSource } from "~~/shared/utils/search-performance-sources";

import {
  accumulatePositions,
  mergeQueryLists,
  trendChanges,
  type CombinedQueryRow,
} from "./merge";
import { bingTrendBounds, GOOGLE_COMBINED_LIMIT } from "./trend";

export type CombinedQueriesResult = ProjectQueriesResult & {
  bing?: SearchPerformanceBingMeta;
};

export const NO_BING: SearchPerformanceBingMeta = {
  connected: false,
  reauthRequired: false,
  excludedReason: null,
  weeks: null,
};

/**
 * GET /api/projects/[cuid]/search-performance/queries. `google` is the
 * Search Console list unchanged; `bing` and `all` read Bing's weekly queries
 * over the whole weeks of the period and, for `all`, add them to Google's per
 * normalized query.
 */
export async function getSearchPerformanceQueries(
  userId: Actor,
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

  const brandSegment =
    filters.brand && filters.brand !== "all"
      ? filters.brand === "branded"
        ? "brand"
        : "non_brand"
      : null;
  const brandSpec = brandSegment
    ? (await loadBrandSpec(context.project.id)).spec
    : null;
  const inBrand = <Row extends { query: string }>(rows: Row[]): Row[] =>
    brandSegment
      ? rows.filter(
          (row) => classifyBrand(row.query, brandSpec!) === brandSegment,
        )
      : rows;

  const bingRows = inBrand(
    await listQueriesIn(siteId, bounds, COMBINED_ROW_CAP),
  );

  /* The 7-day trend, as Search Console's change: the newest Bing week against
     the one before. */
  const coverage = await bingQueryWeeklyRepo.coverage(siteId);
  const trendBounds = bingTrendBounds(coverage.lastPeriod);
  const positionsOf = (
    rows: {
      query: string;
      impressions: number;
      impressionPosition: number | null;
    }[],
  ) =>
    accumulatePositions(
      rows.map((row) => ({
        key: normalizeProjectKeywordQuery(row.query),
        impressions: row.impressions,
        position: row.impressionPosition,
      })),
    );

  const [google, trendRows, firstSeen] = await Promise.all([
    source === "all"
      ? getProjectQueries(userId, projectCuid, filters, {
          limit: GOOGLE_COMBINED_LIMIT,
        })
      : Promise.resolve({ queries: [] }),
    trendBounds
      ? Promise.all([
          listQueriesIn(siteId, trendBounds.last, COMBINED_ROW_CAP),
          listQueriesIn(siteId, trendBounds.before, COMBINED_ROW_CAP),
        ])
      : Promise.resolve(null),
    bingQueryWeeklyRepo.firstSeenPeriods(
      siteId,
      bingRows.map((row) => row.query),
    ),
  ]);
  const bingTrend = trendRows
    ? trendChanges(
        positionsOf(inBrand(trendRows[0])),
        positionsOf(inBrand(trendRows[1])),
      )
    : new Map<string, number>();

  const googleNormalizedKeys = new Set(
    (google.queries as CombinedQueryRow[])
      .filter((row) => !row.isSynthetic)
      .map((row) => normalizeProjectKeywordQuery(row.query)),
  );
  const bingOnlyNormalizedQueries = Array.from(
    new Set(
      bingRows
        .map((row) => normalizeProjectKeywordQuery(row.query))
        .filter((key) => !googleNormalizedKeys.has(key)),
    ),
  );
  const keywordQueryRows = bingOnlyNormalizedQueries.length
    ? await keywordQueryRepo.listByNormalizedQueries(
        context.project.id,
        bingOnlyNormalizedQueries,
      )
    : [];
  const keywordByKey = new Map(
    keywordQueryRows.map((row) => [row.normalizedQuery, row]),
  );
  const targetIds = Array.from(
    new Set(
      keywordQueryRows
        .map((row) => row.targetPageId)
        .filter((id): id is number => typeof id === "number"),
    ),
  );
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
    bing: bingRows.map((row) => ({
      query: row.query,
      clicks: row.clicks,
      impressions: row.impressions,
      impressionPosition: row.impressionPosition,
      firstSeen: firstSeen.get(row.query) ?? row.firstPeriod,
      lastSeen: row.lastPeriod,
    })),
    bingTrend,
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
        ...(keywordQuery ? {} : { bingOnly: true }),
      };
    },
  });

  return { queries: merged, bing: meta };
}
