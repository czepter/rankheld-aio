import * as bingPageWeeklyRepo from "#server/repositories/bing-page-weekly.repo";
import * as gscDailyPageRepo from "#server/repositories/gsc-daily-page.repo";
import * as gscPropertyRepo from "#server/repositories/gsc-property.repo";
import { wholeWeekAnchorBounds } from "#server/services/bing/aggregate";
import {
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
import { requireOwnedProject } from "#server/services/projects/ownership";
import {
  getProjectPerformanceComparisonDateRange,
  type ProjectPerformanceRequestFilters,
} from "#server/utils/project-performance-filters";
import {
  aggregateProjectPages,
  emptyUnattributedProjectPageRows,
  filterProjectPagesByHttpStatus,
  resolveCanonicalProjectPageIdentity,
  summarizeProjectPages,
  type normalizeProjectPageHttpStatusFilter,
  type ProjectPageIdentity,
  type ProjectPagesSummary,
} from "#server/utils/project-pages";
import type { SearchPerformanceBingMeta } from "~~/shared/types/search-performance";
import type { SearchPerformanceSource } from "~~/shared/utils/search-performance-sources";

import {
  mergePageLists,
  pageKeyOf,
  type BingPageInput,
  type CombinedPageRow,
  type PreviousSide,
} from "./merge";
import { NO_BING } from "./queries";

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

  const comparison = getProjectPerformanceComparisonDateRange(filters);
  const compareBounds = wholeWeekAnchorBounds(
    comparison.startDate,
    comparison.endDate,
  );
  const { identities, lookup } = await loadProjectPages(context.project.id);
  const includeGoogle = source === "all";

  const canonicalOf = (pageId: number | null, url: string) => {
    const page = resolvePage(lookup, pageId, url);
    return page ? resolveCanonicalProjectPageIdentity(page, identities) : null;
  };

  const [google, googlePrevious, bingRows, bingPreviousRows, cover] =
    await Promise.all([
      includeGoogle
        ? getProjectPages(userId, projectCuid, filters, null, false)
        : Promise.resolve(null),
      includeGoogle
        ? googlePreviousPages(
            context.project.id,
            identities,
            comparison,
            filters.country,
          )
        : Promise.resolve(new Map<string, PreviousSide>()),
      listPagesIn(siteId, bounds),
      compareBounds ? listPagesIn(siteId, compareBounds) : Promise.resolve([]),
      bingPageWeeklyRepo.coverage(siteId),
    ]);
  const firstSeenByUrl = await bingPageWeeklyRepo.firstSeenPeriods(
    siteId,
    bingRows.map((row) => row.pageUrl),
  );

  const bingPrevious = new Map<string, PreviousSide>();
  const previousParts = new Map<
    string,
    { impressions: number; weighted: number; weight: number }
  >();
  for (const row of bingPreviousRows) {
    const key = pageKeyOf(
      canonicalOf(row.pageId, row.pageUrl)?.url ?? row.pageUrl,
    );
    const part = previousParts.get(key) ?? {
      impressions: 0,
      weighted: 0,
      weight: 0,
    };
    part.impressions += row.impressions;
    if (row.impressionPosition !== null && row.impressionPosition > 0) {
      const weight = row.impressions > 0 ? row.impressions : 1;
      part.weighted += row.impressionPosition * weight;
      part.weight += weight;
    }
    previousParts.set(key, part);
  }
  for (const [key, part] of previousParts) {
    bingPrevious.set(key, {
      impressions: part.impressions,
      position: part.weight > 0 ? part.weighted / part.weight : null,
    });
  }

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
    googlePrevious,
    bing,
    bingPrevious,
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
  const project = await requireOwnedProject(userId, projectCuid);
  const { identities } = await loadProjectPages(project.id);
  return { pages: [], summary: summarizeProjectPages([], identities) };
}

async function googlePreviousPages(
  projectId: number,
  identities: ProjectPageIdentity[],
  comparison: { startDate: string; endDate: string },
  country: string,
): Promise<Map<string, PreviousSide>> {
  const properties = await gscPropertyRepo.findByProjectIds([projectId]);
  if (properties.length === 0) return new Map();
  const rows = (await gscDailyPageRepo.aggregatedPagesByDateRange(
    properties.map((property) => property.id),
    comparison.startDate,
    comparison.endDate,
    country,
    comparison.startDate,
    comparison.startDate,
  )) as Parameters<typeof aggregateProjectPages>[0];
  return new Map(
    aggregateProjectPages(rows, identities).map((page) => [
      pageKeyOf(page.url),
      { impressions: page.impressions, position: page.position },
    ]),
  );
}
