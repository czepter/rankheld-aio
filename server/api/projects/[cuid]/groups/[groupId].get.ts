import { eq } from "drizzle-orm";

import { db } from "#server/db";
import { pages as projectPages } from "#server/db/schema.postgres";
import {
  buildKeywordGroupDetail,
  fetchKeywordGroupHistoricalPageRows,
  fetchKeywordGroupPageRows,
  fetchKeywordGroupQueryMetrics,
  fetchKeywordGroupTrendRows,
  loadKeywordGroupByCuid,
  loadKeywordQueryCandidates,
  loadProjectPropertyIds,
  matchGroupQueries,
  resolveOwnedProject,
} from "#server/utils/keyword-groups";
import { aggregateKeywordGroupMetrics } from "#server/utils/project-group-detail";
import { aggregateProjectQueryDetail } from "#server/utils/project-query-detail";
import type { ProjectPageIdentity } from "#server/utils/project-pages";
import {
  getProjectPerformanceComparisonDateRange,
  getProjectPerformanceRequestFilters,
} from "#server/utils/project-performance-filters";
import type {
  KeywordGroupDetailResponse,
  KeywordGroupMemberRow,
} from "~~/shared/types/keyword-groups";

export default defineEventHandler(
  async (event): Promise<KeywordGroupDetailResponse> => {
    const { project } = await resolveOwnedProject(event);
    const filters = getProjectPerformanceRequestFilters(event);
    const comparison = getProjectPerformanceComparisonDateRange(filters);
    const groupId = getRouterParam(event, "groupId") as string;

    const group = await loadKeywordGroupByCuid(project.id, groupId);
    if (!group) throw createError({ statusCode: 404 });

    const [candidates, propertyIds] = await Promise.all([
      loadKeywordQueryCandidates(project.id),
      loadProjectPropertyIds(project.id),
    ]);
    const { matched, capped } = matchGroupQueries(group, candidates);
    const queries = matched.map((candidate) => candidate.query);

    const emptyDetail = aggregateProjectQueryDetail([], [], []);
    if (queries.length === 0 || propertyIds.length === 0) {
      return {
        group: buildKeywordGroupDetail({
          group,
          matched,
          capped,
          metricsByQuery: new Map(),
        }),
        members: [],
        capped,
        trend: [],
        deltas: emptyDetail.deltas,
        coverage: emptyDetail.coverage,
        pages: [],
        bestPage: null,
        lastDate: null,
      };
    }

    const pageIdentityRows = await db
      .select()
      .from(projectPages)
      .where(eq(projectPages.projectId, project.id))
      .execute();
    const pageIdentities: ProjectPageIdentity[] = pageIdentityRows.map(
      (page) => ({
        id: page.id,
        cuid: page.cuid,
        url: page.url,
        canonicalUrl: page.canonicalUrl,
        statusCode: page.statusCode,
      }),
    );

    const [
      trendRows,
      pageRows,
      historicalPageRows,
      comparisonTrendRows,
      comparisonPageRows,
      metricsByQuery,
    ] = await Promise.all([
      fetchKeywordGroupTrendRows({
        propertyIds,
        country: filters.country,
        queries,
        startDate: filters.startDate,
        endDate: filters.endDate,
      }),
      fetchKeywordGroupPageRows({
        propertyIds,
        queries,
        startDate: filters.startDate,
        endDate: filters.endDate,
      }),
      fetchKeywordGroupHistoricalPageRows({
        propertyIds,
        queries,
        beforeDate: filters.startDate,
      }),
      fetchKeywordGroupTrendRows({
        propertyIds,
        country: filters.country,
        queries,
        startDate: comparison.startDate,
        endDate: comparison.endDate,
      }),
      fetchKeywordGroupPageRows({
        propertyIds,
        queries,
        startDate: comparison.startDate,
        endDate: comparison.endDate,
      }),
      fetchKeywordGroupQueryMetrics({ propertyIds, filters, queries }),
    ]);

    const detail = aggregateProjectQueryDetail(
      trendRows,
      pageRows,
      pageIdentities,
      historicalPageRows,
      comparisonTrendRows,
      comparisonPageRows,
    );

    const members: KeywordGroupMemberRow[] = matched
      .map((candidate) => {
        const row = metricsByQuery.get(candidate.query);
        const metrics = row
          ? aggregateKeywordGroupMetrics([row])
          : { clicks: 0, impressions: 0, ctr: 0, position: null, change: null };
        return {
          id: candidate.cuid,
          query: candidate.query,
          clicks: metrics.clicks,
          impressions: metrics.impressions,
          ctr: metrics.ctr,
          position: metrics.position,
          change: metrics.change,
        };
      })
      .sort((a, b) => b.clicks - a.clicks);

    return {
      group: buildKeywordGroupDetail({ group, matched, capped, metricsByQuery }),
      members,
      capped,
      trend: detail.trend.map((point) => ({
        date: point.date,
        clicks: point.clicks,
        impressions: point.impressions ?? undefined,
        position: point.position ?? undefined,
      })),
      deltas: detail.deltas,
      coverage: detail.coverage,
      pages: detail.pages,
      bestPage: detail.bestPage,
      lastDate: detail.lastDate,
    };
  },
);
