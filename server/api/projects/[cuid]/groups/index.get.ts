import {
  buildKeywordGroupDetail,
  fetchKeywordGroupQueryMetrics,
  loadKeywordGroupsWithRules,
  loadKeywordQueryCandidates,
  loadProjectPropertyIds,
  matchGroupQueries,
  resolveOwnedProject,
} from "#server/utils/keyword-groups";
import { getProjectPerformanceRequestFilters } from "#server/utils/project-performance-filters";
import type { KeywordGroupListResponse } from "~~/shared/types/keyword-groups";

export default defineEventHandler(
  async (event): Promise<KeywordGroupListResponse> => {
    const { project } = await resolveOwnedProject(event);
    const filters = getProjectPerformanceRequestFilters(event);

    const groups = await loadKeywordGroupsWithRules(project.id);
    if (groups.length === 0) return { groups: [] };

    const [candidates, propertyIds] = await Promise.all([
      loadKeywordQueryCandidates(project.id),
      loadProjectPropertyIds(project.id),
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

    const metricsByQuery = await fetchKeywordGroupQueryMetrics({
      propertyIds,
      filters,
      queries: unionQueries,
    });

    const summaries = matchesByGroup
      .map(({ group, matched, capped }) =>
        buildKeywordGroupDetail({ group, matched, capped, metricsByQuery }),
      )
      .sort((a, b) => b.clicks - a.clicks || a.name.localeCompare(b.name));

    return { groups: summaries };
  },
);
