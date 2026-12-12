/**
 * Thresholds of the striking-distance view (queries that rank just behind the
 * first page and are worth pushing).
 *
 * The band is checked on the AGGREGATED value of the whole window, never on
 * the daily rows: filtering days first would throw away the days outside the
 * band and bias the average towards it.
 */

import { OPPORTUNITY_WEIGHTS } from "./opportunity-score";

/**
 * Weights of the query score, in one place so they can be changed in one
 * edit. With analytics they are the weights of the page ranking; without it
 * there is no value part.
 */
export const STRIKING_DISTANCE_SCORE_WEIGHTS = {
  withAnalytics: OPPORTUNITY_WEIGHTS,
  withoutAnalytics: { demand: 0.7, value: 0, reach: 0.3 },
} as const;

/** Sort options of the list; the first one is the default. */
export const STRIKING_DISTANCE_SORTS = [
  "score",
  "impressions",
  "clicks",
  "ctr",
  "position",
  "trend",
] as const;

export type StrikingDistanceSort = (typeof STRIKING_DISTANCE_SORTS)[number];

/**
 * Lower edge of the band, inclusive and unrounded. Not derived from the
 * position buckets (their edges are 3, 10, 20, 50): it is a design decision,
 * the usual SEO convention for "bottom of page one and below".
 */
export const STRIKING_DISTANCE_MIN_POSITION = 5;

/**
 * Upper edge, inclusive and unrounded. Coincides with the `position <= 20`
 * bucket edge, so a query counted in the "11 – 20" bucket of the position
 * distribution is inside this band too.
 */
export const STRIKING_DISTANCE_MAX_POSITION = 20;

/**
 * Impressions needed in the window. An average position from one or two
 * impressions says nothing; checked on the sum, like the band.
 */
export const STRIKING_DISTANCE_MIN_IMPRESSIONS = 10;

/** Rows that can be listed: the first 100 in the chosen order. */
export const STRIKING_DISTANCE_LIMIT = 100;

/**
 * Window used when the caller names no date range. A design decision: four
 * full weeks, so weekday effects cancel out. The shared performance filter
 * defaults to three months; this view deliberately does not.
 */
export const STRIKING_DISTANCE_DEFAULT_WINDOW_DAYS = 28;

/** Longest window evaluated, same bound as the query-insights scan. */
export const STRIKING_DISTANCE_MAX_WINDOW_DAYS = 90;

const DAY_MS = 86_400_000;

const toIsoDate = (date: Date) => date.toISOString().slice(0, 10);

/** The default window: the last 28 days up to and including `today` (UTC). */
export function defaultStrikingDistanceRange(today: Date = new Date()): {
  startDate: string;
  endDate: string;
} {
  const end = new Date(
    Date.UTC(today.getUTCFullYear(), today.getUTCMonth(), today.getUTCDate()),
  );
  const start = new Date(
    end.getTime() - (STRIKING_DISTANCE_DEFAULT_WINDOW_DAYS - 1) * DAY_MS,
  );

  return { startDate: toIsoDate(start), endDate: toIsoDate(end) };
}
