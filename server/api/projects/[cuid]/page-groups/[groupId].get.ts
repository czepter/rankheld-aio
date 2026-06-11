import {
  buildPageGroupDetail,
  fetchCanonicalPageGroupMetricRows,
  findMatchingPageGroupPages,
  loadPageGroupByCuid,
  toPageGroupPageRows,
} from "#server/utils/page-groups";
import { resolveOwnedProject } from "#server/utils/keyword-groups";
import { getProjectPerformanceRequestFilters } from "#server/utils/project-performance-filters";
import type { PageGroupDetailResponse } from "~~/shared/types/page-groups";

export default defineEventHandler(
  async (event): Promise<PageGroupDetailResponse> => {
    const { project } = await resolveOwnedProject(event);
    const filters = getProjectPerformanceRequestFilters(event);
    const groupId = getRouterParam(event, "groupId") as string;

    const group = await loadPageGroupByCuid(project.id, groupId);
    if (!group) {
      return { group: null, pages: [], capped: false, bestPage: null };
    }

    const pages = await fetchCanonicalPageGroupMetricRows({
      projectId: project.id,
      filters,
    });
    const { matched, capped } = findMatchingPageGroupPages(group, pages);
    const pageRows = toPageGroupPageRows(matched);

    return {
      group: buildPageGroupDetail({ group, matched, capped }),
      pages: pageRows,
      capped,
      bestPage: pageRows[0] ?? null,
    };
  },
);
