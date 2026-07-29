import {
  fetchCanonicalPageGroupMetricRows,
  loadPageGroupsWithRules,
} from "#server/services/groups/page-group-metrics";
import {
  buildPageGroupSummary,
  findMatchingPageGroupPages,
} from "#server/services/groups/page-group-presentation";
import { resolveOwnedProject } from "#server/services/projects/ownership";
import { getProjectPerformanceRequestFilters } from "#server/utils/project-performance-filters";
import type { PageGroupListResponse } from "~~/shared/types/page-groups";

export default defineEventHandler(
  async (event): Promise<PageGroupListResponse> => {
    const { project } = await resolveOwnedProject(event);
    const filters = getProjectPerformanceRequestFilters(event);
    const groups = await loadPageGroupsWithRules(project.id);
    if (groups.length === 0) return { groups: [] };

    const pages = await fetchCanonicalPageGroupMetricRows({
      projectId: project.id,
      filters,
    });

    return {
      groups: groups.map((group) => {
        const { matched, capped } = findMatchingPageGroupPages(group, pages);
        return buildPageGroupSummary({ group, matched, capped });
      }),
    };
  },
);
