// Pure helpers of the striking-distance service: no DB, no clock of their own.
// Everything that decides WHICH window is evaluated and HOW a row is shaped
// lives here so it can be unit-tested without a database.

import type { LandingValues } from "#server/services/performance/landing-values";
import { subtractDaysIso } from "#server/utils/date-window";
import { getProjectPerformanceComparisonDateRange } from "#server/utils/project-performance-filters";
import type {
  StrikingDistanceRow,
  StrikingDistanceSerp,
  StrikingDistanceValueMissingReason,
  StrikingDistanceWindow,
} from "~~/shared/types/striking-distance";
import type { GscBrandFilter } from "~~/shared/utils/gsc-filter-support";
import { normalizeProjectKeywordQuery } from "~~/shared/utils/keyword-query-normalize";
import {
  reachabilityOf,
  scoreParts,
  valueMissingReasonOf,
  valueRawOf,
  type PartsScore,
} from "~~/shared/utils/opportunity-score";
import {
  defaultStrikingDistanceRange,
  STRIKING_DISTANCE_MAX_WINDOW_DAYS,
  STRIKING_DISTANCE_SCORE_WEIGHTS,
  type StrikingDistanceSort,
} from "~~/shared/utils/striking-distance";

export type StrikingDistanceFilters = {
  country: string;
  compare: "previous" | "year";
  /** Brand filter (RANKH-62); absent means `all`. */
  brand?: GscBrandFilter;
  /** `null` (both) means the caller named no range: the 28-day default applies. */
  startDate: string | null;
  endDate: string | null;
};

export type ResolvedStrikingDistanceWindow = {
  window: StrikingDistanceWindow;
  comparisonWindow: StrikingDistanceWindow;
  windowClamped: boolean;
};

const daysInclusive = (range: StrikingDistanceWindow) =>
  Math.round(
    (new Date(`${range.endDate}T00:00:00Z`).getTime() -
      new Date(`${range.startDate}T00:00:00Z`).getTime()) /
      86_400_000,
  ) + 1;

/** The range the caller asked for, or the 28-day default ending today. */
export function requestedRange(
  filters: StrikingDistanceFilters,
  today: Date = new Date(),
): StrikingDistanceWindow {
  if (filters.startDate && filters.endDate) {
    return { startDate: filters.startDate, endDate: filters.endDate };
  }

  return defaultStrikingDistanceRange(today);
}

/**
 * Where to look for the newest data day: the requested range, but never more
 * than 90 days back from its end, so the lookup touches a bounded number of
 * hypertable chunks whatever range was asked for.
 */
export function lookupRange(
  requested: StrikingDistanceWindow,
): StrikingDistanceWindow {
  const earliest = subtractDaysIso(
    requested.endDate,
    STRIKING_DISTANCE_MAX_WINDOW_DAYS,
  );

  return {
    startDate: requested.startDate < earliest ? earliest : requested.startDate,
    endDate: requested.endDate,
  };
}

/**
 * The window that is actually evaluated. It ends on the newest day with data
 * and keeps the requested length (at most 90 days), so the trend compares two
 * windows of the same size: shifting only the end would leave a short current
 * window facing a full-length comparison window.
 */
export function resolveWindow(
  filters: StrikingDistanceFilters,
  latestDate: string | null,
  today: Date = new Date(),
): ResolvedStrikingDistanceWindow | null {
  if (!latestDate) return null;

  const requested = requestedRange(filters, today);
  const requestedDays = daysInclusive(requested);
  const days = Math.min(requestedDays, STRIKING_DISTANCE_MAX_WINDOW_DAYS);
  const endDate =
    latestDate < requested.endDate ? latestDate : requested.endDate;
  const window = { startDate: subtractDaysIso(endDate, days - 1), endDate };

  return {
    window,
    comparisonWindow: getProjectPerformanceComparisonDateRange({
      compare: filters.compare,
      ...window,
    }),
    windowClamped: requestedDays > STRIKING_DISTANCE_MAX_WINDOW_DAYS,
  };
}

const round = (value: number, decimals: number) => {
  const factor = 10 ** decimals;

  // `+ 0` turns a rounded -0 into 0.
  return Math.round(value * factor) / factor + 0;
};

const compareText = (left: string, right: string) =>
  left < right ? -1 : left > right ? 1 : 0;

export type StrikingDistancePageTotals = {
  url: string;
  impressions: number;
  clicks: number;
  position: number;
};

/**
 * The order of the pages of one query: most impressions, then more clicks,
 * then the smaller URL. The first one is the best page, the same rule the list
 * query applies in SQL.
 */
export function compareQueryPages(
  left: StrikingDistancePageTotals,
  right: StrikingDistancePageTotals,
): number {
  return (
    right.impressions - left.impressions ||
    right.clicks - left.clicks ||
    compareText(left.url, right.url)
  );
}

/** Every day from `startDate` to `endDate`, both included. */
function daysOf(window: StrikingDistanceWindow): string[] {
  return Array.from({ length: daysInclusive(window) }, (_, index) =>
    subtractDaysIso(window.startDate, -index),
  );
}

/**
 * Impression-weighted position per day of the window, two decimals; null for a
 * day without a row. Several properties of one project are weighted together.
 */
export function dailyPositions(
  window: StrikingDistanceWindow,
  rows: readonly { date: string; position: number; impressions: number }[],
): { date: string; position: number | null }[] {
  const sums = new Map<string, { weighted: number; weight: number }>();

  for (const row of rows) {
    const weight = Math.max(row.impressions, 1);
    const sum = sums.get(row.date) ?? { weighted: 0, weight: 0 };
    sum.weighted += row.position * weight;
    sum.weight += weight;
    sums.set(row.date, sum);
  }

  return daysOf(window).map((date) => {
    const sum = sums.get(date);

    return { date, position: sum ? round(sum.weighted / sum.weight, 2) : null };
  });
}

type MatchInput = {
  query: string;
  clicks: unknown;
  impressions: unknown;
  position: unknown;
  previousPosition: unknown;
  bestPageUrl: string | null;
  bestPageImpressions: unknown;
};

/** A match with its score; numbers unrounded, so that sorting uses them. */
export type ScoredStrikingQuery = PartsScore & {
  query: string;
  clicks: number;
  impressions: number;
  position: number;
  previousPosition: number | null;
  bestPage: { url: string; impressions: number } | null;
  valueRaw: number | null;
  reachRaw: number;
  valueMissingReason: StrikingDistanceValueMissingReason | null;
};

export type StrikingDistanceScoring = {
  /** `null`: analytics is not connected or has nothing for the window. */
  values: LandingValues | null;
  /** Says which of the two it is. */
  analyticsConnected: boolean;
};

export const strikingDistanceWeights = (hasValues: boolean) =>
  hasValues
    ? STRIKING_DISTANCE_SCORE_WEIGHTS.withAnalytics
    : STRIKING_DISTANCE_SCORE_WEIGHTS.withoutAnalytics;

/**
 * Scores every match against all others. `matches` must be all queries of the
 * band, not a page of them: the parts are percentiles.
 */
export function scoreStrikingQueries(
  matches: readonly MatchInput[],
  { values, analyticsConnected }: StrikingDistanceScoring,
): ScoredStrikingQuery[] {
  const queries = matches.map((row) => {
    const position = Number(row.position);
    const totals =
      values && row.bestPageUrl ? values.totalsOfUrl(row.bestPageUrl) : null;
    const valueRaw = values ? valueRawOf(totals, values.valueBasis) : null;

    return {
      query: row.query,
      clicks: Number(row.clicks),
      impressions: Number(row.impressions),
      position,
      previousPosition:
        row.previousPosition === null ? null : Number(row.previousPosition),
      bestPage:
        row.bestPageUrl === null
          ? null
          : {
              url: row.bestPageUrl,
              impressions: Number(row.bestPageImpressions),
            },
      valueRaw,
      reachRaw: reachabilityOf(position),
      valueMissingReason: values
        ? valueMissingReasonOf(totals, values.valueBasis)
        : analyticsConnected
          ? ("no_analytics_data" as const)
          : ("analytics_not_connected" as const),
    };
  });

  const parts = scoreParts(
    queries.map((row) => ({
      demand: row.impressions,
      value: row.valueRaw,
      reach: row.reachRaw,
    })),
    strikingDistanceWeights(values !== null),
  );

  return queries.map((row, index) => ({ ...row, ...parts[index]! }));
}

const changeOf = (row: ScoredStrikingQuery) =>
  row.previousPosition === null ? null : row.previousPosition - row.position;

const ctrOf = (row: ScoredStrikingQuery) =>
  row.impressions > 0 ? row.clicks / row.impressions : 0;

/** The leading key of each sort; higher comes first. */
const SORT_KEYS: Record<
  StrikingDistanceSort,
  (row: ScoredStrikingQuery) => number
> = {
  score: (row) => row.score,
  impressions: (row) => row.impressions,
  clicks: (row) => row.clicks,
  ctr: ctrOf,
  // The best average position is the smallest number.
  position: (row) => -row.position,
  // Biggest gain first; a query without a comparison value comes last.
  trend: (row) => changeOf(row) ?? Number.NEGATIVE_INFINITY,
};

/**
 * A copy in the chosen order. Ties go to the higher score, then more
 * impressions, then the query text, so paging never repeats or skips a row.
 */
export function sortStrikingQueries(
  rows: readonly ScoredStrikingQuery[],
  sort: StrikingDistanceSort,
): ScoredStrikingQuery[] {
  const key = SORT_KEYS[sort];

  return [...rows].sort((left, right) => {
    const a = key(left);
    const b = key(right);
    // Not `b - a`: two rows without a trend would give NaN.
    if (a !== b) return b > a ? 1 : -1;

    return (
      right.score - left.score ||
      right.impressions - left.impressions ||
      compareText(left.query, right.query)
    );
  });
}

export function shapeRows(input: {
  rows: readonly ScoredStrikingQuery[];
  values: LandingValues | null;
  idByNormalizedQuery: Map<string, string>;
  /** The tracked keyword of a query, by normalised text; absent: not tracked. */
  serpByNormalizedQuery?: Map<string, StrikingDistanceSerp>;
}): StrikingDistanceRow[] {
  const weights = strikingDistanceWeights(input.values !== null);
  const part = <TRaw>(
    raw: TRaw,
    percentile: number | null,
    weight: number,
  ) => ({
    raw,
    percentile: percentile === null ? null : round(percentile, 4),
    weight,
    points: round(100 * weight * (percentile ?? 0), 4),
  });

  return input.rows.map((row) => {
    const change = changeOf(row);

    return {
      id:
        input.idByNormalizedQuery.get(
          normalizeProjectKeywordQuery(row.query),
        ) ?? null,
      query: row.query,
      impressions: row.impressions,
      clicks: row.clicks,
      ctr: round(ctrOf(row) * 100, 2),
      position: round(row.position, 2),
      bestPage: row.bestPage,
      // Same sign as every rank delta in the app: positive means better.
      change: change === null ? null : round(change, 1),
      score: row.score,
      demand: part(row.impressions, row.demandPct, weights.demand),
      value: {
        ...part(
          row.valueRaw === null ? null : round(row.valueRaw, 4),
          row.valuePct,
          weights.value,
        ),
        basis: input.values?.valueBasis ?? null,
      },
      reachability: part(round(row.reachRaw, 4), row.reachPct, weights.reach),
      valueMissing: row.valueRaw === null,
      valueMissingReason: row.valueMissingReason,
      serp:
        input.serpByNormalizedQuery?.get(
          normalizeProjectKeywordQuery(row.query),
        ) ?? null,
    };
  });
}
