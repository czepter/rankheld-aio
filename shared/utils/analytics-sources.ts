/**
 * The analytics sources a project can use, and what each of them can measure.
 * One source per project; numbers of different sources are never mixed.
 */

export const ANALYTICS_PROVIDER_IDS = [
  "google",
  "matomo",
  "plausible",
  "umami",
] as const;

export type AnalyticsProviderId = (typeof ANALYTICS_PROVIDER_IDS)[number];

/** The sources reached with a token the user creates there. */
export type AnalyticsTokenProviderId = Exclude<AnalyticsProviderId, "google">;

export type AnalyticsMetric =
  "sessions" | "activeUsers" | "engagedSessions" | "keyEvents" | "revenue";

/** Whether a source delivers a metric per day and per landing page. */
export type MetricCapability = { day: boolean; landingPage: boolean };

export type AnalyticsCapabilities = Record<AnalyticsMetric, MetricCapability>;

/**
 * What `engagementRate` means for a source: its own measure of engaged visits,
 * or visits that were not a bounce. Null without the metric.
 */
export type AnalyticsEngagementBasis = "engaged" | "bounce" | null;
