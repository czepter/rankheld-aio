import * as bingPageWeeklyRepo from "#server/repositories/bing-page-weekly.repo";
import { wholeWeekAnchorBounds } from "#server/services/bing/aggregate";
import {
  COMBINED_ROW_CAP,
  excludedReason,
  listPagesIn,
  loadContext,
  loadProjectPages,
  loadWeeks,
  NO_WEEKS,
  resolvePage,
  toWeeks,
} from "#server/services/bing/read";
import {
  getProjectPages,
  type ProjectPagesResult,
} from "#server/services/performance/pages-list";
import { requireProjectAccess } from "#server/services/projects/access";
import type { ProjectPerformanceRequestFilters } from "#server/utils/project-performance-filters";
import {
  createProjectPageCanonicalResolver,
  emptyUnattributedProjectPageRows,
  filterProjectPagesByHttpStatus,
  summarizeProjectPages,
  type normalizeProjectPageHttpStatusFilter,
  type ProjectPagesSummary,
} from "#server/utils/project-pages";
import type { SearchPerformanceBingMeta } from "~~/shared/types/search-performance";
import type { SearchPerformanceSource } from "~~/shared/utils/search-performance-sources";

import {
  accumulatePositions,
  mergePageLists,
  pageKeyOf,
  trendChanges,
  type BingPageInput,
  type CombinedPageRow,
} from "./merge";
import { NO_BING } from "./queries";
import { bingTrendBounds } from "./trend";

export type CombinedPagesResult = ProjectPagesResult & {
  bing?: SearchPerformanceBingMeta;
};

type HttpStatusFilter = ReturnType<typeof normalizeProjectPageHttpStatusFilter>;

/**
 * GET /api/projects/[cuid]/search-performance/pages. `google` is the Search
 * Console list unchanged. `bing` and `all` read Bing's weekly pages over the
 * whole weeks of the period, attribute each URL to a project page the way the
 * Google rows are, and add the two per page key.
 */
export async function getSearchPerformancePages(
  userId: string,
  projectCuid: string,
  filters: ProjectPerformanceRequestFilters,
  httpStatusFilter: HttpStatusFilter,
  isAllMode: boolean,
  source: SearchPerformanceSource,
): Promise<CombinedPagesResult> {
  // The bare identity list has no figures to add.
  if (source === "google" || isAllMode) {
    return getProjectPages(
      userId,
      projectCuid,
      filters,
      httpStatusFilter,
      isAllMode,
    );
  }

  const context = await loadContext(userId, projectCuid);
  const googleOnly = async (bing: SearchPerformanceBingMeta) => ({
    ...(source === "all"
      ? await getProjectPages(
          userId,
          projectCuid,
          filters,
          httpStatusFilter,
          false,
        )
      : await emptyPages(userId, projectCuid)),
    bing,
  });
  if (!context) return googleOnly(NO_BING);

  const base = { connected: true, reauthRequired: context.reauthRequired };
  const excluded = excludedReason(filters, { brandCapable: false });
  if (excluded) {
    return googleOnly({ ...base, excludedReason: excluded, weeks: NO_WEEKS });
  }

  const siteId = context.site.id;
  const bounds = wholeWeekAnchorBounds(filters.startDate, filters.endDate);
  const meta: SearchPerformanceBingMeta = {
    ...base,
    excludedReason: null,
    weeks: toWeeks(await loadWeeks(siteId, filters.startDate, filters.endDate)),
  };
  if (!bounds) return googleOnly(meta);

  const { identities, lookup } = await loadProjectPages(context.project.id);
  const includeGoogle = source === "all";
  const canonicalResolver = createProjectPageCanonicalResolver(identities);

  const canonicalOf = (pageId: number | null, url: string) => {
    const page = resolvePage(lookup, pageId, url);
    return page ? canonicalResolver.resolveCanonical(page) : null;
  };

  /* The 7-day trend, as Search Console's change: the newest Bing week against
     the one before. */
  const cover = await bingPageWeeklyRepo.coverage(siteId);
  const trendBounds = bingTrendBounds(cover.lastPeriod);
  const [google, bingRows, trendRows] = await Promise.all([
    includeGoogle
      ? getProjectPages(userId, projectCuid, filters, null, false)
      : Promise.resolve(null),
    listPagesIn(siteId, bounds, COMBINED_ROW_CAP),
    trendBounds
      ? Promise.all([
          listPagesIn(siteId, trendBounds.last, COMBINED_ROW_CAP),
          listPagesIn(siteId, trendBounds.before, COMBINED_ROW_CAP),
        ])
      : Promise.resolve(null),
  ]);
  const firstSeenByUrl = await bingPageWeeklyRepo.firstSeenPeriods(
    siteId,
    bingRows.map((row) => row.pageUrl),
  );

  const positionsOf = (rows: typeof bingRows) =>
    accumulatePositions(
      rows.map((row) => ({
        key: pageKeyOf(
          canonicalOf(row.pageId, row.pageUrl)?.url ?? row.pageUrl,
        ),
        impressions: row.impressions,
        position: row.impressionPosition,
      })),
    );
  const bingTrend = trendRows
    ? trendChanges(positionsOf(trendRows[0]), positionsOf(trendRows[1]))
    : new Map<string, number>();

  const bing: BingPageInput[] = bingRows.map((row) => {
    const identity = canonicalOf(row.pageId, row.pageUrl);
    return {
      url: row.pageUrl,
      identity: identity
        ? {
            cuid: identity.cuid,
            url: identity.url,
            title: identity.title ?? null,
            statusCode: identity.statusCode ?? null,
          }
        : null,
      clicks: row.clicks,
      impressions: row.impressions,
      impressionPosition: row.impressionPosition,
      firstSeen: firstSeenByUrl.get(row.pageUrl) ?? row.firstPeriod,
    };
  });

  const merged = mergePageLists({
    google: (google?.pages ?? []) as CombinedPageRow[],
    bing,
    bingTrend,
    bingHasEarlier:
      cover.firstPeriod !== null && cover.firstPeriod < bounds.from,
    startDate: filters.startDate,
  });

  const matched = merged.filter((row) => !row.unmatched);
  const googleSummary = google?.summary as ProjectPagesSummary | undefined;
  const summary = summarizeProjectPages(
    matched as Parameters<typeof summarizeProjectPages>[0],
    identities,
    googleSummary?.unattributed ?? emptyUnattributedProjectPageRows(),
  );
  const pages = httpStatusFilter
    ? filterProjectPagesByHttpStatus(
        matched as Parameters<typeof filterProjectPagesByHttpStatus>[0],
        identities,
        httpStatusFilter,
      )
    : merged;

  return { pages, summary, bing: meta };
}

async function emptyPages(
  userId: string,
  projectCuid: string,
): Promise<ProjectPagesResult> {
  /* The discovered pages and their status counts stay, without figures. */
  const project = await requireProjectAccess(
    userId,
    projectCuid,
    "project.read",
  );
  const { identities } = await loadProjectPages(project.id);
  return { pages: [], summary: summarizeProjectPages([], identities) };
}
