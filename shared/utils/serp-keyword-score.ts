/**
 * Score of a tracked keyword on Striking Distance ("SERP-Keywords" tab).
 *
 * The same formula and weights as the query score, with one change: demand is
 * the monthly search volume of the keyword instead of the impressions of the
 * window, because a keyword without Search Console data has no impressions.
 * Value is what the ranking page did in the analytics window, reachability is
 * `(21 − position) / 17` of the best tracked position (desktop or mobile).
 */

import {
  OPPORTUNITY_MAX_POSITION,
  OPPORTUNITY_MIN_POSITION,
  reachabilityOf,
  scoreParts,
  type PartsScore,
} from "./opportunity-score";
import { STRIKING_DISTANCE_SCORE_WEIGHTS } from "./striking-distance";

/** Best tracked position of the band, both edges inclusive (4 to 20). */
export const SERP_KEYWORD_MIN_POSITION = OPPORTUNITY_MIN_POSITION;
export const SERP_KEYWORD_MAX_POSITION = OPPORTUNITY_MAX_POSITION;

/** Rows that can be listed on the tab: the first 100 in the chosen order. */
export const SERP_KEYWORD_LIMIT = 100;

/** Sort options of the SERP-Keywords tab; the first one is the default. */
export const SERP_KEYWORD_SORTS = ["score", "volume", "position"] as const;

export type SerpKeywordSort = (typeof SERP_KEYWORD_SORTS)[number];

/** Days of positions behind the trend line of a row. */
export const SERP_KEYWORD_TREND_DAYS = 28;

/** The better of the two tracked positions; null when neither ranks. */
export function bestSerpPosition(
  desktop: number | null,
  mobile: number | null,
): number | null {
  if (desktop === null) return mobile;
  if (mobile === null) return desktop;
  return Math.min(desktop, mobile);
}

export function isInSerpBand(best: number | null): best is number {
  return (
    best !== null &&
    best >= SERP_KEYWORD_MIN_POSITION &&
    best <= SERP_KEYWORD_MAX_POSITION
  );
}

/** Same weights as the query score: no value part without analytics data. */
export const serpKeywordWeights = (hasValues: boolean) =>
  hasValues
    ? STRIKING_DISTANCE_SCORE_WEIGHTS.withAnalytics
    : STRIKING_DISTANCE_SCORE_WEIGHTS.withoutAnalytics;

export type SerpKeywordScoreInput = {
  /** Monthly search volume; unknown counts as 0. */
  searchVolume: number | null;
  /** Value of the ranking page in the basis of the project; null when missing. */
  value: number | null;
  /** The best tracked position, inside the band. */
  bestPosition: number;
};

/**
 * Scores every keyword against all others of the band, in input order. `items`
 * has to be all keywords of the band, not a page of them: each part is a
 * percentile.
 */
export function scoreSerpKeywords(
  items: readonly SerpKeywordScoreInput[],
  hasValues: boolean,
): PartsScore[] {
  return scoreParts(
    items.map((item) => ({
      demand: item.searchVolume ?? 0,
      value: item.value,
      reach: reachabilityOf(item.bestPosition),
    })),
    serpKeywordWeights(hasValues),
  );
}
