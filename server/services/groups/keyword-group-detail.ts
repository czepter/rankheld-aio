import * as keywordGroupRepo from "#server/repositories/keyword-group.repo";
import * as pageRepo from "#server/repositories/page.repo";
import { ServiceError } from "#server/services/errors";
import {
  buildKeywordGroupDetail,
  fetchKeywordGroupQueryMetrics,
  loadKeywordGroupByCuid,
  loadKeywordQueryCandidates,
  loadProjectPropertyIds,
  matchGroupQueries,
} from "#server/services/groups/keyword-group-shared";
import { requireProjectAccess } from "#server/services/projects/access";
import {
  HISTORICAL_PAGE_LOOKBACK_DAYS,
  subtractDaysIso,
} from "#server/utils/date-window";
import { withDbRetry } from "#server/utils/db-retry";
import { aggregateKeywordGroupMetrics } from "#server/utils/project-group-detail";
import type {
  DailyProjectPageRow,
  ProjectPageIdentity,
} from "#server/utils/project-pages";
import {
  aggregateProjectQueryDetail,
  type DailyProjectQueryTrendRow,
  type HistoricalProjectQueryPageRow,
} from "#server/utils/project-query-detail";
import {
  getProjectPerformanceComparisonDateRange,
  type ProjectPerformanceRequestFilters,
} from "#server/utils/project-performance-filters";
import type {
  KeywordGroupDetailResponse,
  KeywordGroupMemberRow,
} from "~~/shared/types/keyword-groups";

/**
 * GET /api/projects/[cuid]/groups/[groupId], relocated from
 * server/api/projects/[cuid]/groups/[groupId].get.ts (Task 4 of the
 * sub-project 4 plan) with database calls routed through
 * server/repositories/keyword-group.repo.ts and server/repositories/page.repo.ts.
 * Aggregation logic is unchanged.
 *
 * No characterization snapshot exists for this endpoint (Tasks 1-2 only
 * froze the group/page-group mutation endpoints) — this relocation is
 * verified by `npx tsc --noEmit` and a manual read-through against the
 * original, not by a snapshot diff.
 */

type RawTrendRow = {
  date: string;
  clicks: unknown;
  impressions?: unknown;
  position?: unknown;
};

type RawPageRow = {
  pageId?: unknown;
  pageUrl: string;
  clicks: unknown;
  impressions: unknown;
  position: unknown;
};

function toFiniteNumber(value: unknown): number {
  const number = Number(value);
  return Number.isFinite(number) ? number : 0;
}

function toOptionalFiniteNumber(value: unknown): number | undefined {
  if (value === null || value === undefined) return undefined;

  const number = Number(value);
  return Number.isFinite(number) ? number : undefined;
}

function normalizeTrendRows(
  rows: readonly RawTrendRow[],
): DailyProjectQueryTrendRow[] {
  return rows.map((row) => ({
    date: row.date,
    clicks: toFiniteNumber(row.clicks),
    impressions: toOptionalFiniteNumber(row.impressions),
    position: toOptionalFiniteNumber(row.position),
  }));
}

function normalizePageRows(rows: readonly RawPageRow[]): DailyProjectPageRow[] {
  return rows.map((row) => ({
    pageId: typeof row.pageId === "number" ? row.pageId : null,
    pageUrl: row.pageUrl,
    clicks: toFiniteNumber(row.clicks),
    impressions: toFiniteNumber(row.impressions),
    position: toOptionalFiniteNumber(row.position) ?? null,
  }));
}

function normalizeHistoricalPageRows(
  rows: readonly (RawPageRow & { date: string })[],
): HistoricalProjectQueryPageRow[] {
  return rows.map((row) => ({
    date: row.date,
    pageId: typeof row.pageId === "number" ? row.pageId : null,
    pageUrl: row.pageUrl,
    clicks: toFiniteNumber(row.clicks),
    impressions: toFiniteNumber(row.impressions),
    position: toOptionalFiniteNumber(row.position) ?? null,
  }));
}

/** Every query of this page only reads, so a dropped connection is retried. */
const retryRead = <T>(read: () => Promise<T>) =>
  withDbRetry(read, { retryConnectionErrors: true });

/** GET /api/projects/[cuid]/groups/[groupId]. */
export async function getKeywordGroupDetail(
  userId: string,
  projectCuid: string,
  groupCuid: string,
  filters: ProjectPerformanceRequestFilters,
  now: Date = new Date(),
): Promise<KeywordGroupDetailResponse> {
  const project = await retryRead(() =>
    requireProjectAccess(userId, projectCuid, "project.read"),
  );
  const comparison = getProjectPerformanceComparisonDateRange(filters);

  const group = await retryRead(() =>
    loadKeywordGroupByCuid(project.id, groupCuid),
  );
  if (!group) throw new ServiceError(404, "Keyword group not found");

  const [candidates, propertyIds] = await Promise.all([
    retryRead(() => loadKeywordQueryCandidates(project.id)),
    retryRead(() => loadProjectPropertyIds(project.id)),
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

  const pageIdentityRows = await retryRead(() =>
    pageRepo.listByProjectId(project.id),
  );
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
    retryRead(() =>
      keywordGroupRepo.trendRowsByQueries(
        propertyIds,
        filters.country,
        queries,
        filters.startDate,
        filters.endDate,
      ),
    ).then((rows) => normalizeTrendRows(rows)),
    retryRead(() =>
      keywordGroupRepo.pageRowsByQueries(
        propertyIds,
        queries,
        filters.startDate,
        filters.endDate,
      ),
    ).then((rows) => normalizePageRows(rows)),
    retryRead(() =>
      keywordGroupRepo.historicalPageRowsByQueries(
        propertyIds,
        subtractDaysIso(filters.startDate, HISTORICAL_PAGE_LOOKBACK_DAYS),
        filters.startDate,
        queries,
      ),
    ).then((rows) => normalizeHistoricalPageRows(rows)),
    retryRead(() =>
      keywordGroupRepo.trendRowsByQueries(
        propertyIds,
        filters.country,
        queries,
        comparison.startDate,
        comparison.endDate,
      ),
    ).then((rows) => normalizeTrendRows(rows)),
    retryRead(() =>
      keywordGroupRepo.pageRowsByQueries(
        propertyIds,
        queries,
        comparison.startDate,
        comparison.endDate,
      ),
    ).then((rows) => normalizePageRows(rows)),
    retryRead(() =>
      fetchKeywordGroupQueryMetrics({ propertyIds, filters, queries, now }),
    ),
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
}
