/** Derived Google Analytics numbers and the shared types of the read paths. */

export type AnalyticsTotals = {
  sessions: number;
  activeUsers: number;
  engagedSessions: number;
  keyEvents: number;
  revenue: number;
};

export const EMPTY_ANALYTICS_TOTALS: AnalyticsTotals = {
  sessions: 0,
  activeUsers: 0,
  engagedSessions: 0,
  keyEvents: 0,
  revenue: 0,
};

/**
 * Engagement rate as `engaged sessions / sessions` over a range. Derived at
 * read time from the summed counts: a stored daily rate would make every
 * multi-day rate an average of averages. Null without sessions.
 */
export function engagementRate(
  engagedSessions: number,
  sessions: number,
): number | null {
  if (!(sessions > 0)) return null;
  return engagedSessions / sessions;
}

export function addTotals(
  a: AnalyticsTotals,
  b: AnalyticsTotals,
): AnalyticsTotals {
  return {
    sessions: a.sessions + b.sessions,
    activeUsers: a.activeUsers + b.activeUsers,
    engagedSessions: a.engagedSessions + b.engagedSessions,
    keyEvents: a.keyEvents + b.keyEvents,
    revenue: a.revenue + b.revenue,
  };
}

/** The state of a project's analytics connection, as the gates report it. */
export type AnalyticsGate = "ok" | "missing" | "reauth";

export type AnalyticsDateRange = { startDate: string; endDate: string };

export const ANALYTICS_SUMMARY_DAYS = 28;
/** A sync older than this shows "Stand <Datum>" in the UI. */
export const ANALYTICS_STALE_AFTER_DAYS = 3;

/** What a sync noticed about the numbers Google returned. */
export type GaSyncNotes = {
  sampled: boolean;
  thresholded: boolean;
  otherRow: boolean;
};

export const EMPTY_GA_SYNC_NOTES: GaSyncNotes = {
  sampled: false,
  thresholded: false,
  otherRow: false,
};
