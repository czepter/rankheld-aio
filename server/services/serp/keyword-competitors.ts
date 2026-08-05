import type {
  KeywordCompetitor,
  SerpMovement,
  SerpResultItem,
} from "~~/shared/types/serp-rankings";
import { normalizeDomain } from "./competitors";

export type { KeywordCompetitor, SerpMovement };

/**
 * Pairs the project's tracked competitors with their position on one SERP.
 * A competitor absent from this SERP is kept with a null rank — "not here"
 * is information, not a row to drop.
 */
export function matchKeywordCompetitors(
  tracked: readonly { domain: string; label: string | null }[],
  items: readonly Pick<SerpResultItem, "rank" | "domain">[],
  ownRank: number | null,
  avgPositionByDomain: ReadonlyMap<string, number | null>,
): KeywordCompetitor[] {
  const bestRankByDomain = new Map<string, number>();
  for (const item of items) {
    const key = normalizeDomain(item.domain);
    const existing = bestRankByDomain.get(key);
    if (existing === undefined || item.rank < existing) {
      bestRankByDomain.set(key, item.rank);
    }
  }

  return tracked.map((competitor) => {
    const key = normalizeDomain(competitor.domain);
    const rank = bestRankByDomain.get(key) ?? null;
    return {
      domain: key,
      label: competitor.label,
      rank,
      avgPosition: avgPositionByDomain.get(key) ?? null,
      placesAhead: rank !== null && ownRank !== null ? ownRank - rank : null,
    };
  });
}

/** URLs that entered or left the SERP since the previous measured day. */
export function computeSerpMovement(
  items: readonly Pick<SerpResultItem, "url">[],
  previousItems: readonly Pick<SerpResultItem, "url">[],
): SerpMovement {
  if (previousItems.length === 0) return { entered: 0, left: 0 };

  const now = new Set(items.map((i) => i.url));
  const before = new Set(previousItems.map((i) => i.url));

  let entered = 0;
  for (const url of now) if (!before.has(url)) entered += 1;

  let left = 0;
  for (const url of before) if (!now.has(url)) left += 1;

  return { entered, left };
}

/** Per-keyword competitor rollup for the tracked-keywords listing. */
export type TrackedKeywordCompetitorSummary = {
  /** Best-ranking tracked competitor on this SERP; null when none is listed. */
  top: {
    domain: string;
    label: string | null;
    rank: number;
    placesAhead: number | null;
  } | null;
  /** Tracked competitors ranking above the own result. An unranked own result puts every listed competitor ahead. */
  ahead: number;
  /** Tracked competitors listed on this SERP at all. */
  onSerp: number;
  /** Competitors the project tracks, listed here or not. Distinguishes "tracks none" from "none ranks here". */
  tracked: number;
};

export function summarizeKeywordCompetitors(
  competitors: readonly KeywordCompetitor[],
  ownRank: number | null,
): TrackedKeywordCompetitorSummary {
  const listed = competitors.filter(
    (competitor): competitor is KeywordCompetitor & { rank: number } =>
      competitor.rank !== null,
  );

  if (listed.length === 0) {
    return { top: null, ahead: 0, onSerp: 0, tracked: competitors.length };
  }

  const best = listed.reduce((left, right) =>
    right.rank < left.rank ? right : left,
  );

  return {
    top: {
      domain: best.domain,
      label: best.label,
      rank: best.rank,
      placesAhead: best.placesAhead,
    },
    ahead:
      ownRank === null
        ? listed.length
        : listed.filter((competitor) => competitor.rank < ownRank).length,
    onSerp: listed.length,
    tracked: competitors.length,
  };
}
