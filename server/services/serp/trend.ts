import * as serpRankingRepo from "#server/repositories/serp-ranking.repo";
import * as trackedKeywordRepo from "#server/repositories/tracked-keyword.repo";
import { ownItemForDomain } from "#server/workers/lib/serp/dataforseo";
import type {
  RankingsSummary,
  SerpTrendPoint,
  TrackedKeywordDto,
} from "~~/shared/types/serp-rankings";
import { avgPosition } from "~~/shared/utils/serp-position";
import { toIsoDate } from "./clock";
import { toItems, unweightedVisibilityScore, visibilityScore } from "./ranking-shapes";

/**
 * Project-wide SERP trend for the rankings chart: one point per day that has
 * at least one measurement, aggregating own-domain rank across all active
 * tracked keywords. Purely SERP-sourced (serp_rankings) — no GSC data.
 * Relocated from server/utils/serp-keywords.ts's `getProjectSerpTrend` (Task
 * 5 of the sub-project 4 plan), database calls routed through repositories.
 *
 * The `now` clock is threaded through (default `new Date()`) because `since`
 * is derived from it — the original computed it from a bare `new Date()`
 * inline.
 */
export async function getProjectSerpTrend(
  projectId: number,
  domain: string,
  days: number,
  now: Date = new Date(),
): Promise<SerpTrendPoint[]> {
  const tracked =
    await trackedKeywordRepo.listActiveSerpKeywordIdsByProject(projectId);

  const serpKeywordIds = [...new Set(tracked.map((t) => t.serpKeywordId))];
  if (serpKeywordIds.length === 0) return [];

  const since = new Date(now);
  since.setUTCDate(since.getUTCDate() - days);
  const sinceIso = toIsoDate(since);

  const rows = await serpRankingRepo.listDateItemsBySerpKeywordIdsSinceDate(
    serpKeywordIds,
    sinceIso,
  );

  const byDate = new Map<
    string,
    { measured: number; ranks: (number | null)[]; pagesTop3: Set<string>; pagesTop10: Set<string> }
  >();
  for (const row of rows) {
    const bucket =
      byDate.get(row.date) ??
      { measured: 0, ranks: [], pagesTop3: new Set(), pagesTop10: new Set() };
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
      const rankedOnly = bucket.ranks.filter(
        (r): r is number => r !== null,
      );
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
