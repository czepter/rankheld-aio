import { ownRankForDomain } from "#server/workers/lib/serp/dataforseo";
import type {
  RankHistoryPoint,
  SerpFeatureFlag,
  SerpResultItem,
  SerpSnapshot,
} from "~~/shared/types/serp-rankings";

/**
 * Pure shaping helpers relocated UNCHANGED from server/utils/serp-keywords.ts
 * (Task 5 of the sub-project 4 plan) — no database calls, so nothing here
 * needed to move to a repository. Kept together because every SERP
 * read-service composes with these.
 */

export function toItems(value: unknown): SerpResultItem[] {
  return Array.isArray(value) ? (value as SerpResultItem[]) : [];
}

export function toFeatures(value: unknown): SerpFeatureFlag[] {
  return Array.isArray(value) ? (value as SerpFeatureFlag[]) : [];
}

/**
 * Organic CTR-curve weights (rank 1-10) used for the visibility score, based
 * on published aggregate CTR studies (Advanced Web Ranking) — a page ranking
 * #1 captures the full 100% weight, #11+ captures 0.
 */
const VISIBILITY_WEIGHTS: Record<number, number> = {
  1: 100,
  2: 60,
  3: 40,
  4: 30,
  5: 22,
  6: 16,
  7: 12,
  8: 9,
  9: 7,
  10: 5,
};

function visibilityWeight(rank: number | null): number {
  if (rank === null) return 0;
  return VISIBILITY_WEIGHTS[rank] ?? 0;
}

/** 0-100 CTR-weighted share of ranking potential captured across all tracked keywords. */
export function visibilityScore(ranks: readonly (number | null)[]): number {
  if (ranks.length === 0) return 0;
  const total = ranks.reduce<number>(
    (sum, rank) => sum + visibilityWeight(rank),
    0,
  );
  return Math.round((total / ranks.length) * 10) / 10;
}

export function buildSnapshotFromRanking(
  ranking: { items: unknown; features: unknown; fetchedAt: Date },
  domain: string,
): SerpSnapshot {
  const items = toItems(ranking.items);
  return {
    measuredAt: ranking.fetchedAt.toISOString(),
    ownDomain: domain,
    ownRank: ownRankForDomain(items, domain),
    items,
    features: toFeatures(ranking.features),
  };
}

export type RankHistoryRow = { date: string; rank: number | null };

export function aggregateRankHistory(rows: readonly RankHistoryRow[]) {
  const ranked = rows.filter(
    (r): r is { date: string; rank: number } => typeof r.rank === "number",
  );
  if (ranked.length === 0) {
    return {
      bestPosition: null,
      worstPosition: null,
      avgPosition: null,
      current: null,
      change: null,
    };
  }

  const sorted = [...ranked].sort((a, b) => a.date.localeCompare(b.date));
  const current = sorted[sorted.length - 1]!.rank;
  const previous = sorted.length > 1 ? sorted[sorted.length - 2]!.rank : null;

  return {
    bestPosition: Math.min(...ranked.map((r) => r.rank)),
    worstPosition: Math.max(...ranked.map((r) => r.rank)),
    avgPosition:
      Math.round(
        (ranked.reduce((sum, r) => sum + r.rank, 0) / ranked.length) * 100,
      ) / 100,
    current,
    change: previous !== null ? previous - current : null,
  };
}

export function mergeRankAndClicksByDate(
  rankDays: readonly { date: string; rank: number | null }[],
  clicksByDate: ReadonlyMap<string, number>,
): RankHistoryPoint[] {
  return rankDays.map((day) => ({
    date: day.date,
    exactRank: day.rank,
    gscClicks: clicksByDate.has(day.date) ? clicksByDate.get(day.date)! : null,
  }));
}
