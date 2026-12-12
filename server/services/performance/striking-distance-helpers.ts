// Pure helpers of the striking-distance service: no DB, no clock of their own.
// Everything that decides WHICH window is evaluated and HOW a row is shaped
// lives here so it can be unit-tested without a database.

import { subtractDaysIso } from "#server/utils/date-window";
import { getProjectPerformanceComparisonDateRange } from "#server/utils/project-performance-filters";
import type {
  StrikingDistanceRow,
  StrikingDistanceWindow,
} from "~~/shared/types/striking-distance";
import type { GscBrandFilter } from "~~/shared/utils/gsc-filter-support";
import { normalizeProjectKeywordQuery } from "~~/shared/utils/keyword-query-normalize";
import {
  defaultStrikingDistanceRange,
  STRIKING_DISTANCE_MAX_WINDOW_DAYS,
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

type QueryPageInput = {
  query: string;
  pageUrl: string;
  impressions: unknown;
  clicks: unknown;
};

/**
 * Per query, the page with the most impressions; on a tie more clicks, then
 * the smaller URL. Impressions rather than best position: a single hit at
 * position 3 does not make a page the one to optimise.
 */
export function pickBestPages(
  rows: QueryPageInput[],
): Map<string, { url: string; impressions: number }> {
  const best = new Map<
    string,
    { url: string; impressions: number; clicks: number }
  >();

  for (const row of rows) {
    const candidate = {
      url: row.pageUrl,
      impressions: Number(row.impressions),
      clicks: Number(row.clicks),
    };
    const current = best.get(row.query);

    if (
      !current ||
      candidate.impressions > current.impressions ||
      (candidate.impressions === current.impressions &&
        (candidate.clicks > current.clicks ||
          (candidate.clicks === current.clicks && candidate.url < current.url)))
    ) {
      best.set(row.query, candidate);
    }
  }

  return new Map(
    [...best].map(([query, page]) => [
      query,
      { url: page.url, impressions: page.impressions },
    ]),
  );
}

type CurrentQueryInput = {
  query: string;
  clicks: unknown;
  impressions: unknown;
  position: unknown;
};

const round = (value: number, decimals: number) => {
  const factor = 10 ** decimals;

  // `+ 0` turns a rounded -0 into 0.
  return Math.round(value * factor) / factor + 0;
};

export function shapeRows(input: {
  current: CurrentQueryInput[];
  previousPositions: Map<string, number>;
  bestPages: Map<string, { url: string; impressions: number }>;
  idByNormalizedQuery: Map<string, string>;
}): StrikingDistanceRow[] {
  return input.current.map((row) => {
    const clicks = Number(row.clicks);
    const impressions = Number(row.impressions);
    const position = Number(row.position);
    const previous = input.previousPositions.get(row.query);

    return {
      id:
        input.idByNormalizedQuery.get(
          normalizeProjectKeywordQuery(row.query),
        ) ?? null,
      query: row.query,
      impressions,
      clicks,
      ctr: impressions > 0 ? round((clicks / impressions) * 100, 2) : 0,
      position: round(position, 2),
      bestPage: input.bestPages.get(row.query) ?? null,
      // Same sign as every rank delta in the app: positive means better.
      change: previous === undefined ? null : round(previous - position, 1),
    };
  });
}
