import {
  buildKeywordGroupDetail,
  fetchActiveQueries,
  fetchKeywordGroupQueryMetrics,
  fetchKeywordGroupQueryPagePairs,
  loadKeywordGroupsWithRules,
  loadKeywordQueryCandidates,
  loadProjectPropertyIds,
  matchGroupQueries,
} from "#server/services/groups/keyword-group-shared";
import { previousWindow } from "#server/utils/date-window";
import type { ProjectPerformanceRequestFilters } from "#server/utils/project-performance-filters";
import type { KeywordGroupListResponse } from "~~/shared/types/keyword-groups";

/**
 * The keyword group list of GET /api/projects/[cuid]/groups: per group the
 * Search Console figures over its member queries. Moved out of the route
 * unchanged so the combined Search Performance list can start from it.
 * `compare` replaces the window before the period for the deltas.
 */
export async function listKeywordGroups(
  projectId: number,
  filters: ProjectPerformanceRequestFilters,
  compare?: { startDate: string; endDate: string },
): Promise<KeywordGroupListResponse> {
  const groups = await loadKeywordGroupsWithRules(projectId);
  if (groups.length === 0) return { groups: [] };

  const [candidates, propertyIds] = await Promise.all([
    loadKeywordQueryCandidates(projectId),
    loadProjectPropertyIds(projectId),
  ]);

  // Resolve membership for every group in JS, then aggregate the UNION of all
  // matched queries in a single bounded hypertable pass (no per-group query).
  const matchesByGroup = groups.map((group) => ({
    group,
    ...matchGroupQueries(group, candidates),
  }));
  const unionQueries = Array.from(
    new Set(
      matchesByGroup.flatMap((entry) =>
        entry.matched.map((candidate) => candidate.query),
      ),
    ),
  );

  /* The Google tab compares with the window just before the period; the
     combined lists pass the compare range the Bing side uses too. */
  const previous =
    compare ?? previousWindow(filters.startDate, filters.endDate);

  const [
    metricsByQuery,
    previousMetricsByQuery,
    pagePairs,
    previousActiveQueries,
  ] = await Promise.all([
    fetchKeywordGroupQueryMetrics({
      propertyIds,
      filters,
      queries: unionQueries,
    }),
    fetchKeywordGroupQueryMetrics({
      propertyIds,
      filters: {
        ...filters,
        startDate: previous.startDate,
        endDate: previous.endDate,
      },
      queries: unionQueries,
    }),
    fetchKeywordGroupQueryPagePairs({
      propertyIds,
      queries: unionQueries,
      startDate: filters.startDate,
      endDate: filters.endDate,
    }),
    fetchActiveQueries({
      propertyIds,
      country: filters.country,
      queries: unionQueries,
      startDate: previous.startDate,
      endDate: previous.endDate,
    }),
  ]);

  // query -> distinct pages it ranked on this window.
  const pagesByQuery = new Map<string, Set<string>>();
  for (const { query, pageUrl } of pagePairs) {
    const set = pagesByQuery.get(query) ?? new Set<string>();
    set.add(pageUrl);
    pagesByQuery.set(query, set);
  }

  // A query is active now if it summed any impressions this window.
  const currentActiveQueries = new Set(
    unionQueries.filter(
      (query) => Number(metricsByQuery.get(query)?.impressions ?? 0) > 0,
    ),
  );

  const summaries = matchesByGroup
    .map(({ group, matched, capped }) => {
      const summary = buildKeywordGroupDetail({
        group,
        matched,
        capped,
        metricsByQuery,
      });

      const pages = new Set<string>();
      let activeNow = 0;
      let activePrevious = 0;
      let previousClicks = 0;
      let previousImpressions = 0;
      for (const candidate of matched) {
        const queryPages = pagesByQuery.get(candidate.query);
        if (queryPages) for (const url of queryPages) pages.add(url);
        if (currentActiveQueries.has(candidate.query)) activeNow += 1;
        if (previousActiveQueries.has(candidate.query)) activePrevious += 1;
        const previousMetrics = previousMetricsByQuery.get(candidate.query);
        if (previousMetrics) {
          previousClicks += Number(previousMetrics.clicks ?? 0);
          previousImpressions += Number(previousMetrics.impressions ?? 0);
        }
      }

      return {
        ...summary,
        pageCount: pages.size,
        activeKeywordDelta: activeNow - activePrevious,
        deltaClicks: summary.clicks - previousClicks,
        deltaImpressions: summary.impressions - previousImpressions,
      };
    })
    .sort((a, b) => b.clicks - a.clicks || a.name.localeCompare(b.name));

  return { groups: summaries };
}
