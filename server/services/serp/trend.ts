import * as serpKeywordRepo from "#server/repositories/serp-keyword.repo";
import * as serpRankingRepo from "#server/repositories/serp-ranking.repo";
import * as trackedKeywordRepo from "#server/repositories/tracked-keyword.repo";
import { ownItemForDomain } from "#server/workers/lib/serp/dataforseo";
import { getProjectPerformanceComparisonDateRange } from "#server/utils/project-performance-filters";
import type {
  RankingsSummary,
  SerpTrendPoint,
  TrackedKeywordDto,
} from "~~/shared/types/serp-rankings";
import { avgPosition } from "~~/shared/utils/serp-position";
import {
  toItems,
  unweightedVisibilityScore,
  visibilityScore,
} from "./ranking-shapes";

/**
 * Project-wide SERP trend for the rankings chart: one point per day that has
 * at least one measurement, aggregating own-domain rank across all active
 * tracked keywords. Purely SERP-sourced (serp_rankings) — no GSC data.
 *
 * Takes an explicit `[startDate, endDate]` window — same date-range contract
 * as GSC's performance filters (app/utils/project-performance-filters.ts +
 * server/utils/project-performance-filters.ts), not a bare day-count. SERP
 * pages reuse that exact filter mechanism (AppPrototypeDateRangeFilter,
 * `compare: previous|year`) rather than a second, SERP-only picker — a
 * snapshot-per-day metric and a summed-per-day metric differ only in which
 * reducer runs inside the window, not in how the window itself is chosen.
 */
export async function getProjectSerpTrend(
  projectId: number,
  domain: string,
  startDate: string,
  endDate: string,
): Promise<SerpTrendPoint[]> {
  const tracked =
    await trackedKeywordRepo.listActiveSerpKeywordIdsByProject(projectId);

  const serpKeywordIds = [...new Set(tracked.map((t) => t.serpKeywordId))];
  if (serpKeywordIds.length === 0) return [];

  const rows = await serpRankingRepo.listDateItemsBySerpKeywordIdsInRange(
    serpKeywordIds,
    startDate,
    endDate,
  );

  const byDate = new Map<
    string,
    {
      measured: number;
      ranks: (number | null)[];
      pagesTop3: Set<string>;
      pagesTop10: Set<string>;
    }
  >();
  for (const row of rows) {
    const bucket = byDate.get(row.date) ?? {
      measured: 0,
      ranks: [],
      pagesTop3: new Set(),
      pagesTop10: new Set(),
    };
    bucket.measured += 1;
    const item = ownItemForDomain(toItems(row.items), domain);
    bucket.ranks.push(item?.rank ?? null);
    if (item && item.rank <= 10) bucket.pagesTop10.add(item.url);
    if (item && item.rank <= 3) bucket.pagesTop3.add(item.url);
    byDate.set(row.date, bucket);
  }

  return [...byDate.entries()]
    .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
    .map(([date, bucket]) => {
      const rankedOnly = bucket.ranks.filter((r): r is number => r !== null);
      return {
        date,
        trackedCount: bucket.measured,
        rankingCount: rankedOnly.length,
        avgPosition: avgPosition(rankedOnly).value,
        top1: rankedOnly.filter((r) => r <= 1).length,
        top3: rankedOnly.filter((r) => r <= 3).length,
        top10: rankedOnly.filter((r) => r <= 10).length,
        pagesTop3: bucket.pagesTop3.size,
        pagesTop10: bucket.pagesTop10.size,
        // Daily trend has no per-row keyword attribution to weight by volume
        // (see unweightedVisibilityScore's doc comment) — the headline KPI
        // in summarizeRankings below is the volume-weighted one.
        visibilityScore: unweightedVisibilityScore(bucket.ranks),
      };
    });
}

/** Relocated from server/utils/serp-keywords.ts; avgPosition/visibilityScore now route through the shared, volume-aware helpers (see ranking-shapes.ts). */
export function summarizeRankings(
  keywords: readonly TrackedKeywordDto[],
): RankingsSummary {
  let top3 = 0;
  let top10 = 0;
  let improved = 0;
  let declined = 0;
  const pagesTop3 = new Set<string>();
  const pagesTop10 = new Set<string>();

  for (const k of keywords) {
    if (typeof k.position === "number") {
      if (k.position <= 3) top3++;
      if (k.position <= 10) top10++;
      if (k.rankingUrl) {
        if (k.position <= 3) pagesTop3.add(k.rankingUrl);
        if (k.position <= 10) pagesTop10.add(k.rankingUrl);
      }
    }
    if (typeof k.change === "number") {
      if (k.change > 0) improved++;
      else if (k.change < 0) declined++;
    }
  }

  const position = avgPosition(keywords.map((k) => k.position));
  const visibility = visibilityScore(
    keywords.map((k) => ({ rank: k.position, volume: k.searchVolume })),
  );

  return {
    trackedCount: keywords.length,
    rankingCount: position.rankedCount,
    avgPosition: position.value,
    top3,
    top10,
    improved,
    declined,
    pagesTop3: pagesTop3.size,
    pagesTop10: pagesTop10.size,
    visibilityScore: visibility.score,
    visibilityWeighted: visibility.weighted,
    visibilityKeywordsWithVolume: visibility.keywordsWithVolume,
  };
}

export type SerpWindowSummary = {
  trackedCount: number;
  rankedCount: number;
  avgPosition: number | null;
  visibilityScore: number;
  visibilityWeighted: boolean;
  visibilityKeywordsWithVolume: number;
  /** population stddev of the window's daily avgPosition series; null with fewer than 2 measured days. */
  volatility: number | null;
};

const EMPTY_WINDOW_SUMMARY: SerpWindowSummary = {
  trackedCount: 0,
  rankedCount: 0,
  avgPosition: null,
  visibilityScore: 0,
  visibilityWeighted: false,
  visibilityKeywordsWithVolume: 0,
  volatility: null,
};

function populationStdDev(values: readonly number[]): number | null {
  if (values.length < 2) return null;
  const mean = values.reduce((sum, v) => sum + v, 0) / values.length;
  const variance =
    values.reduce((sum, v) => sum + (v - mean) ** 2, 0) / values.length;
  return Math.round(Math.sqrt(variance) * 10) / 10;
}

/**
 * One project's SERP performance aggregated over a single [startDate,
 * endDate] window — the building block for both the window-scoped KPI
 * (avgPosition/visibility "for the selected period") and the compare delta
 * (this function called twice, current + comparison window, see
 * getProjectSerpComparison). Per-keyword avgPosition-in-window feeds the
 * volume-weighted visibilityScore, matching summarizeRankings' formula
 * exactly — same shared/utils/serp-position.ts + ranking-shapes.ts
 * visibilityScore() — just fed a window average instead of the latest rank.
 */
export async function getProjectSerpWindowSummary(
  projectId: number,
  domain: string,
  startDate: string,
  endDate: string,
): Promise<SerpWindowSummary> {
  const tracked =
    await trackedKeywordRepo.listActiveSerpKeywordIdsByProject(projectId);
  const serpKeywordIds = [...new Set(tracked.map((t) => t.serpKeywordId))];
  if (serpKeywordIds.length === 0) return EMPTY_WINDOW_SUMMARY;

  const rows = await serpRankingRepo.listDateItemsBySerpKeywordIdsInRange(
    serpKeywordIds,
    startDate,
    endDate,
  );

  const ranksByKeyword = new Map<number, number[]>();
  const dailyRanks = new Map<string, (number | null)[]>();
  for (const row of rows) {
    const item = ownItemForDomain(toItems(row.items), domain);
    if (item) {
      const list = ranksByKeyword.get(row.serpKeywordId) ?? [];
      list.push(item.rank);
      ranksByKeyword.set(row.serpKeywordId, list);
    }
    const dayList = dailyRanks.get(row.date) ?? [];
    dayList.push(item?.rank ?? null);
    dailyRanks.set(row.date, dayList);
  }

  const keywordRows = await serpKeywordRepo.findByIds(serpKeywordIds);
  const normalizedKeywords = [
    ...new Set(keywordRows.map((k) => k.normalizedKeyword)),
  ];
  const volumeRows =
    await serpKeywordRepo.findVolumesByNormalizedKeywords(normalizedKeywords);
  const volumeByKey = new Map(
    volumeRows.map((v) => [
      `${v.normalizedKeyword}:${v.locationCode}:${v.languageCode}`,
      v,
    ]),
  );

  const perKeywordAvgRank = keywordRows.map((unit) => {
    const ranks = ranksByKeyword.get(unit.id) ?? [];
    const volume =
      volumeByKey.get(
        `${unit.normalizedKeyword}:${unit.locationCode}:${unit.languageCode}`,
      )?.searchVolume ?? null;
    return { rank: avgPosition(ranks).value, volume };
  });

  const position = avgPosition(perKeywordAvgRank.map((k) => k.rank));
  const visibility = visibilityScore(perKeywordAvgRank);

  const dailyAvgPositions = [...dailyRanks.values()]
    .map(
      (ranks) =>
        avgPosition(ranks.filter((r): r is number => r !== null)).value,
    )
    .filter((v): v is number => v !== null);

  return {
    trackedCount: serpKeywordIds.length,
    rankedCount: position.rankedCount,
    avgPosition: position.value,
    visibilityScore: visibility.score,
    visibilityWeighted: visibility.weighted,
    visibilityKeywordsWithVolume: visibility.keywordsWithVolume,
    volatility: populationStdDev(dailyAvgPositions),
  };
}

export type SerpComparisonDeltas = {
  /** current - previous; negative = improved (lower rank number is better), matching calculateProjectPerformanceKpiDeltas' positionDelta convention. */
  avgPositionDelta: number | null;
  /** current - previous; positive = improved (higher visibility is better). */
  visibilityScoreDelta: number | null;
};

export type SerpComparisonResult = {
  summary: SerpWindowSummary;
  comparisonSummary: SerpWindowSummary;
  deltas: SerpComparisonDeltas;
};

/**
 * Window summary for the current filter range plus the comparison window
 * GSC's compare mode implies (previous equal-length period, or same period
 * one year back — server/utils/project-performance-filters.ts's
 * getProjectPerformanceComparisonDateRange, reused verbatim so SERP's
 * "previous"/"year" means exactly what it means on every GSC page), and the
 * deltas between them.
 */
export async function getProjectSerpComparison(
  projectId: number,
  domain: string,
  filters: { startDate: string; endDate: string; compare: "previous" | "year" },
): Promise<SerpComparisonResult> {
  const comparisonRange = getProjectPerformanceComparisonDateRange(filters);

  const [summary, comparisonSummary] = await Promise.all([
    getProjectSerpWindowSummary(
      projectId,
      domain,
      filters.startDate,
      filters.endDate,
    ),
    getProjectSerpWindowSummary(
      projectId,
      domain,
      comparisonRange.startDate,
      comparisonRange.endDate,
    ),
  ]);

  const avgPositionDelta =
    summary.avgPosition !== null && comparisonSummary.avgPosition !== null
      ? Math.round((summary.avgPosition - comparisonSummary.avgPosition) * 10) /
        10
      : null;
  const visibilityScoreDelta =
    summary.rankedCount > 0 && comparisonSummary.rankedCount > 0
      ? Math.round(
          (summary.visibilityScore - comparisonSummary.visibilityScore) * 10,
        ) / 10
      : null;

  return {
    summary,
    comparisonSummary,
    deltas: { avgPositionDelta, visibilityScoreDelta },
  };
}
