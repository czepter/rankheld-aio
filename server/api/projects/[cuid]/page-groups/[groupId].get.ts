import {
  fetchCanonicalPageGroupMetricRows,
  fetchPageGroupTrendRows,
  loadPageGroupByCuid,
} from "#server/services/groups/page-group-metrics";
import {
  buildPageGroupDetail,
  findMatchingPageGroupPages,
  toPageGroupPageRows,
} from "#server/services/groups/page-group-presentation";
import { resolveOwnedProject } from "#server/services/projects/ownership";
import {
  getProjectPerformanceComparisonDateRange,
  getProjectPerformanceRequestFilters,
} from "#server/utils/project-performance-filters";
import type { PageGroupDetailResponse } from "~~/shared/types/page-groups";

export default defineEventHandler(
  async (event): Promise<PageGroupDetailResponse> => {
    const { project } = await resolveOwnedProject(event);
    const filters = getProjectPerformanceRequestFilters(event);
    const comparisonFilters = {
      ...filters,
      ...getProjectPerformanceComparisonDateRange(filters),
    };
    const groupId = getRouterParam(event, "groupId") as string;

    const group = await loadPageGroupByCuid(project.id, groupId);
    if (!group) {
      return {
        group: null,
        pages: [],
        capped: false,
        bestPage: null,
        trend: [],
        deltas: { clicks: null, impressions: null, ctr: 0, position: 0 },
        coverage: {
          pageCount: 0,
          pageCountDelta: 0,
          bestPosition: null,
          bestPositionDelta: 0,
          top3Count: 0,
          top3CountDelta: 0,
          top10Count: 0,
          top10CountDelta: 0,
        },
        lastDate: null,
      };
    }

    const [pages, comparisonPages] = await Promise.all([
      fetchCanonicalPageGroupMetricRows({
        projectId: project.id,
        filters,
      }),
      fetchCanonicalPageGroupMetricRows({
        projectId: project.id,
        filters: comparisonFilters,
      }),
    ]);
    const { matched, capped } = findMatchingPageGroupPages(group, pages);
    const { matched: comparisonMatched } = findMatchingPageGroupPages(
      group,
      comparisonPages,
    );
    const trend = await fetchPageGroupTrendRows({
      projectId: project.id,
      filters,
      pages: matched,
    });
    const pageRows = toPageGroupPageRows(matched);
    const detail = buildPageGroupDetail({
      group,
      matched,
      comparisonMatched,
      trend,
      capped,
    });

    return {
      group: detail,
      pages: pageRows,
      capped,
      bestPage: detail.bestPage,
      trend: detail.trend,
      deltas: detail.deltas,
      coverage: detail.coverage,
      lastDate: detail.lastDate,
    };
  },
);
