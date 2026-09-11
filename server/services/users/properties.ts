import * as userPropertyRepo from "#server/repositories/user-property.repo";
import {
  DEFAULT_SELECTED_PERFORMANCE_METRICS,
  normalizePerformanceChartScale,
  normalizePerformanceMetrics,
  PROJECT_ONPAGE_CHART_SCALE_PROPERTY_KEY,
  PROJECT_ONPAGE_SELECTED_METRICS_PROPERTY_KEY,
  PROJECT_ONPAGE_TREND_LINE_PROPERTY_KEY,
  PROJECT_PAGE_DETAIL_SELECTED_METRICS_PROPERTY_KEY,
  PROJECT_PERFORMANCE_CHART_SCALE_PROPERTY_KEY,
  PROJECT_PERFORMANCE_SELECTED_METRICS_PROPERTY_KEY,
  PROJECT_PERFORMANCE_TREND_LINE_PROPERTY_KEY,
  PROJECT_QUERY_DETAIL_SELECTED_METRICS_PROPERTY_KEY,
  PROJECT_SEARCH_CONSOLE_CHART_SCALE_PROPERTY_KEY,
  PROJECT_SEARCH_CONSOLE_SELECTED_METRICS_PROPERTY_KEY,
  PROJECT_SEARCH_CONSOLE_TREND_LINE_PROPERTY_KEY,
  PROJECT_SERP_KEYWORD_DETAIL_CHART_SCALE_PROPERTY_KEY,
  PROJECT_SERP_KEYWORD_DETAIL_SELECTED_METRICS_PROPERTY_KEY,
  PROJECT_SERP_OVERVIEW_CHART_SCALE_PROPERTY_KEY,
  PROJECT_SERP_OVERVIEW_SELECTED_METRICS_PROPERTY_KEY,
  PROJECT_SERP_OVERVIEW_TREND_LINE_PROPERTY_KEY,
} from "~~/shared/utils/project-performance-chart";

/**
 * Split out of server/utils/user-properties.ts (spec 5.1), which held raw
 * Drizzle behind a name that read exactly like a service import at every call
 * site — the blind spot the layering rule was extended to cover. The two
 * queries moved to server/repositories/user-property.repo.ts; the key
 * allow-list, per-key defaults and value normalization below are unchanged,
 * because none of that is persistence.
 */

// Grouped by value shape so normalization follows the group, not a per-key
// list that a new board has to remember to extend in three places.
const metricsKeys = [
  PROJECT_PERFORMANCE_SELECTED_METRICS_PROPERTY_KEY,
  PROJECT_PAGE_DETAIL_SELECTED_METRICS_PROPERTY_KEY,
  PROJECT_QUERY_DETAIL_SELECTED_METRICS_PROPERTY_KEY,
  PROJECT_SERP_KEYWORD_DETAIL_SELECTED_METRICS_PROPERTY_KEY,
  PROJECT_SEARCH_CONSOLE_SELECTED_METRICS_PROPERTY_KEY,
  PROJECT_SERP_OVERVIEW_SELECTED_METRICS_PROPERTY_KEY,
  PROJECT_ONPAGE_SELECTED_METRICS_PROPERTY_KEY,
] as const;

const chartScaleKeys = [
  PROJECT_PERFORMANCE_CHART_SCALE_PROPERTY_KEY,
  PROJECT_SERP_KEYWORD_DETAIL_CHART_SCALE_PROPERTY_KEY,
  PROJECT_SEARCH_CONSOLE_CHART_SCALE_PROPERTY_KEY,
  PROJECT_SERP_OVERVIEW_CHART_SCALE_PROPERTY_KEY,
  PROJECT_ONPAGE_CHART_SCALE_PROPERTY_KEY,
] as const;

const trendLineKeys = [
  PROJECT_PERFORMANCE_TREND_LINE_PROPERTY_KEY,
  PROJECT_SEARCH_CONSOLE_TREND_LINE_PROPERTY_KEY,
  PROJECT_SERP_OVERVIEW_TREND_LINE_PROPERTY_KEY,
  PROJECT_ONPAGE_TREND_LINE_PROPERTY_KEY,
] as const;

export type UserPropertyKey =
  | (typeof metricsKeys)[number]
  | (typeof chartScaleKeys)[number]
  | (typeof trendLineKeys)[number];

const isIn = (keys: readonly string[], key: string) => keys.includes(key);

const allowedUserPropertyKeys = new Set<string>([
  ...metricsKeys,
  ...chartScaleKeys,
  ...trendLineKeys,
]);

export function parseUserPropertyKey(value: unknown): UserPropertyKey | null {
  if (typeof value !== "string") return null;
  return allowedUserPropertyKeys.has(value) ? (value as UserPropertyKey) : null;
}

export function defaultUserPropertyValue(key: UserPropertyKey) {
  if (
    key === PROJECT_PERFORMANCE_SELECTED_METRICS_PROPERTY_KEY ||
    key === PROJECT_PAGE_DETAIL_SELECTED_METRICS_PROPERTY_KEY ||
    key === PROJECT_QUERY_DETAIL_SELECTED_METRICS_PROPERTY_KEY
  ) {
    return [...DEFAULT_SELECTED_PERFORMANCE_METRICS];
  }

  if (
    key === PROJECT_PERFORMANCE_CHART_SCALE_PROPERTY_KEY ||
    key === PROJECT_SERP_KEYWORD_DETAIL_CHART_SCALE_PROPERTY_KEY
  ) {
    return null;
  }

  if (key === PROJECT_PERFORMANCE_TREND_LINE_PROPERTY_KEY) {
    return false;
  }

  // PROJECT_SERP_KEYWORD_DETAIL_SELECTED_METRICS_PROPERTY_KEY deliberately
  // falls through to null here rather than joining the
  // DEFAULT_SELECTED_PERFORMANCE_METRICS branch above: that default is
  // ["clicks", "impressions"], and the keyword detail page's own
  // readStoredMetrics helper only applies its default of ["exactRank"] when
  // the server hands back an empty/absent value. Defaulting it here would
  // land new users on impressions, a metric with no series on this page.
  return null;
}

export function normalizeUserPropertyValue(
  key: UserPropertyKey,
  value: unknown,
) {
  if (isIn(metricsKeys, key)) return normalizePerformanceMetrics(value);
  if (isIn(chartScaleKeys, key)) return normalizePerformanceChartScale(value);
  if (isIn(trendLineKeys, key)) return value === true;
  return value;
}

export async function getUserPropertyValue({
  key,
  userId,
}: {
  key: UserPropertyKey;
  userId: string;
}) {
  const row = await userPropertyRepo.findByUserAndKey(userId, key);

  // Absence of a row, not falsiness of the value: a stored `false` (the
  // trend-line toggle) and a stored `null` (the chart scale) are both real
  // settings, and falling back to the default for either would silently undo
  // what the user chose.
  if (!row) {
    return defaultUserPropertyValue(key);
  }

  return normalizeUserPropertyValue(key, row.value);
}

export async function setUserPropertyValue({
  key,
  userId,
  value,
}: {
  key: UserPropertyKey;
  userId: string;
  value: unknown;
}) {
  const normalizedValue = normalizeUserPropertyValue(key, value);

  await userPropertyRepo.upsert(userId, key, normalizedValue);

  return normalizedValue;
}
