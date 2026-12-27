import {
  fetchCanonicalPageGroupMetricRows,
  fetchPageGroupTrendRows,
  loadPageGroupByCuid,
  loadPageGroupMetricsContext,
} from "#server/services/groups/page-group-metrics";
import {
  buildPageGroupDetail,
  findMatchingPageGroupPages,
  toPageGroupPageRows,
} from "#server/services/groups/page-group-presentation";
import { requireProjectAccessForEvent } from "#server/utils/project-access-event";
import {
  getProjectPerformanceComparisonDateRange,
  getProjectPerformanceRequestFilters,
} from "#server/utils/project-performance-filters";
import type { PageGroupDetailResponse } from "~~/shared/types/page-groups";

export default defineEventHandler(
  async (event): Promise<PageGroupDetailResponse> => {
    const { project } = await requireProjectAccessForEvent(
      event,
      "project.read",
    );
    const filters = getProjectPerformanceRequestFilters(event);
    const comparisonFilters = {
      ...filters,
      ...getProjectPerformanceComparisonDateRange(filters),
    };
    const groupId = getRouterParam(event, "groupId") as string;

    const group = await loadPageGroupByCuid(project.id, groupId);
    if (!group) {
      // RE-RECORDED (spec 6.3 finding 6). This used to answer 200 with a
      // fully-populated zero body and `group: null` for a group that does not
      // exist. Two things were wrong with that. The sibling
      // groups/[groupId].get.ts throws 404 for the identical condition, so the
      // same question about two group kinds got two answers; and PUT and
      // DELETE on THIS resource already 404 for an unknown groupId, so the
      // divergence was inside one resource, not just across two.
      //
      // A 200 also asserts the group exists and has no traffic, which is a
      // real state and not this one — any client distinguishing "empty group"
      // from "no such group" could not, and caches treat the two identically.
      throw createError({
        statusCode: 404,
        statusMessage: "Page group not found",
      });
    }

    const preloaded = await loadPageGroupMetricsContext(project.id);
    const [pages, comparisonPages] = await Promise.all([
      fetchCanonicalPageGroupMetricRows({
        projectId: project.id,
        filters,
        preloaded,
      }),
      fetchCanonicalPageGroupMetricRows({
        projectId: project.id,
        filters: comparisonFilters,
        preloaded,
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
      preloaded,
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
