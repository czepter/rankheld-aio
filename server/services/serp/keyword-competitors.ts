import type {
  KeywordCompetitor,
  SerpMovement,
  SerpResultItem,
  TrackedKeywordCompetitorSummary,
} from "~~/shared/types/serp-rankings";
import {
  isPositionKnown,
  type ListCoverage,
} from "~~/shared/utils/serp-coverage";
import { normalizeDomain } from "./competitors";

export type {
  KeywordCompetitor,
  SerpMovement,
  TrackedKeywordCompetitorSummary,
};

/**
 * Pairs the project's tracked competitors with their position on one SERP.
 * A competitor absent from this SERP is kept with a null rank — "not here"
 * is information, not a row to drop. With the list's `coverage`, one absent
 * from a list that ended early is unknown instead (RANKH-136).
 */
export function matchKeywordCompetitors(
  tracked: readonly { domain: string; label: string | null }[],
  items: readonly Pick<SerpResultItem, "rank" | "domain">[],
  ownRank: number | null,
  avgPositionByDomain: ReadonlyMap<string, number | null>,
  coverage?: ListCoverage,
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
      ...(coverage && !isPositionKnown(rank, coverage)
        ? { positionUnknown: true, checkedDepth: coverage.checkedDepth }
        : {}),
    };
  });
}

/**
 * URLs that entered or left the SERP since the previous measured day.
 * `depth` is how far both lists were checked (RANKH-115): below it, a URL
 * neither entered nor left.
 */
export function computeSerpMovement(
  items: readonly Pick<SerpResultItem, "url" | "rank">[],
  previousItems: readonly Pick<SerpResultItem, "url" | "rank">[],
  depth = Number.POSITIVE_INFINITY,
): SerpMovement {
  if (previousItems.length === 0) return { entered: 0, left: 0 };

  const urls = (list: typeof items) =>
    new Set(list.filter((i) => i.rank <= depth).map((i) => i.url));
  const now = urls(items);
  const before = urls(previousItems);

  let entered = 0;
  for (const url of now) if (!before.has(url)) entered += 1;

  let left = 0;
  for (const url of before) if (!now.has(url)) left += 1;

  return { entered, left };
}

/**
 * The competitor domains that stood ahead of us on one SERP.
 *
 * Null rather than an empty set whenever the question cannot be answered —
 * no measurement that day, or we were unranked on it. An empty set means
 * "measured, nobody was ahead", and the two must not collapse: only the
 * first is an honest reason to stay quiet about an overtake.
 */
export function aheadDomains(
  items: readonly Pick<SerpResultItem, "rank" | "domain">[] | null,
  ownRank: number | null,
): Set<string> | null {
  if (items === null || ownRank === null) return null;

  const ahead = new Set<string>();
  for (const item of items) {
    if (item.rank < ownRank) ahead.add(normalizeDomain(item.domain));
  }
  return ahead;
}

export function summarizeKeywordCompetitors(
  competitors: readonly KeywordCompetitor[],
  ownRank: number | null,
  /** Output of `aheadDomains` for the previous measured day; null when it cannot be stated. */
  previouslyAhead: ReadonlySet<string> | null = null,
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
      wasAhead:
        previouslyAhead === null ? null : previouslyAhead.has(best.domain),
    },
    ahead:
      ownRank === null
        ? listed.length
        : listed.filter((competitor) => competitor.rank < ownRank).length,
    onSerp: listed.length,
    tracked: competitors.length,
  };
}
