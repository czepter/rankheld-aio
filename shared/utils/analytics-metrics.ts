/** Derived analytics numbers and the shared types of the read paths. */

/**
 * The numbers of one day, landing page or range. `engagedSessions`,
 * `keyEvents` and `revenue` are null when the source does not measure them;
 * 0 always means "measured, and it was zero".
 */
export type AnalyticsTotals = {
  sessions: number;
  activeUsers: number;
  engagedSessions: number | null;
  keyEvents: number | null;
  revenue: number | null;
};

export const EMPTY_ANALYTICS_TOTALS: AnalyticsTotals = {
  sessions: 0,
  activeUsers: 0,
  engagedSessions: 0,
  keyEvents: 0,
  revenue: 0,
};

/** The sum of what was measured; null only when neither side was. */
export function sumNullable(a: number | null, b: number | null): number | null {
  if (a === null) return b;
  if (b === null) return a;
  return a + b;
}

/**
 * Engagement rate as `engaged sessions / sessions` over a range. Derived at
 * read time from the summed counts: a stored daily rate would make every
 * multi-day rate an average of averages. Null without sessions, and when
 * engagement is not measured.
 */
export function engagementRate(
  engagedSessions: number | null,
  sessions: number,
): number | null {
  if (engagedSessions === null || !(sessions > 0)) return null;
  return engagedSessions / sessions;
}

export function addTotals(
  a: AnalyticsTotals,
  b: AnalyticsTotals,
): AnalyticsTotals {
  return {
    sessions: a.sessions + b.sessions,
    activeUsers: a.activeUsers + b.activeUsers,
    engagedSessions: sumNullable(a.engagedSessions, b.engagedSessions),
    keyEvents: sumNullable(a.keyEvents, b.keyEvents),
    revenue: sumNullable(a.revenue, b.revenue),
  };
}

/** The state of a project's analytics connection, as the gates report it. */
export type AnalyticsGate = "ok" | "missing" | "reauth";

export type AnalyticsDateRange = { startDate: string; endDate: string };

export const ANALYTICS_SUMMARY_DAYS = 28;
/** A sync older than this shows "Stand <Datum>" in the UI. */
export const ANALYTICS_STALE_AFTER_DAYS = 3;

/** What a sync noticed about the numbers the source returned. */
export type AnalyticsSyncNotes = {
  sampled: boolean;
  thresholded: boolean;
  otherRow: boolean;
  /** The source answered the organic search segment with no data at all. */
  segmentEmpty?: boolean;
};

export const EMPTY_ANALYTICS_SYNC_NOTES: AnalyticsSyncNotes = {
  sampled: false,
  thresholded: false,
  otherRow: false,
};
