import { and, eq } from "drizzle-orm";

import { db, schema } from "~~/server/db";
import {
  DEFAULT_SELECTED_PERFORMANCE_METRICS,
  normalizePerformanceChartScale,
  normalizePerformanceMetrics,
  PROJECT_PAGE_DETAIL_SELECTED_METRICS_PROPERTY_KEY,
  PROJECT_PERFORMANCE_CHART_SCALE_PROPERTY_KEY,
  PROJECT_PERFORMANCE_SELECTED_METRICS_PROPERTY_KEY,
  PROJECT_PERFORMANCE_TREND_LINE_PROPERTY_KEY,
  PROJECT_QUERY_DETAIL_SELECTED_METRICS_PROPERTY_KEY,
} from "~~/shared/utils/project-performance-chart";

const allowedUserPropertyKeys = new Set([
  PROJECT_PERFORMANCE_SELECTED_METRICS_PROPERTY_KEY,
  PROJECT_PERFORMANCE_CHART_SCALE_PROPERTY_KEY,
  PROJECT_PERFORMANCE_TREND_LINE_PROPERTY_KEY,
  PROJECT_PAGE_DETAIL_SELECTED_METRICS_PROPERTY_KEY,
  PROJECT_QUERY_DETAIL_SELECTED_METRICS_PROPERTY_KEY,
]);

export type UserPropertyKey =
  | typeof PROJECT_PERFORMANCE_SELECTED_METRICS_PROPERTY_KEY
  | typeof PROJECT_PERFORMANCE_CHART_SCALE_PROPERTY_KEY
  | typeof PROJECT_PERFORMANCE_TREND_LINE_PROPERTY_KEY
  | typeof PROJECT_PAGE_DETAIL_SELECTED_METRICS_PROPERTY_KEY
  | typeof PROJECT_QUERY_DETAIL_SELECTED_METRICS_PROPERTY_KEY;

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

  if (key === PROJECT_PERFORMANCE_CHART_SCALE_PROPERTY_KEY) {
    return null;
  }

  if (key === PROJECT_PERFORMANCE_TREND_LINE_PROPERTY_KEY) {
    return false;
  }

  return null;
}

export function normalizeUserPropertyValue(
  key: UserPropertyKey,
  value: unknown,
) {
  if (
    key === PROJECT_PERFORMANCE_SELECTED_METRICS_PROPERTY_KEY ||
    key === PROJECT_PAGE_DETAIL_SELECTED_METRICS_PROPERTY_KEY ||
    key === PROJECT_QUERY_DETAIL_SELECTED_METRICS_PROPERTY_KEY
  ) {
    return normalizePerformanceMetrics(value);
  }

  if (key === PROJECT_PERFORMANCE_CHART_SCALE_PROPERTY_KEY) {
    return normalizePerformanceChartScale(value);
  }

  if (key === PROJECT_PERFORMANCE_TREND_LINE_PROPERTY_KEY) {
    return value === true;
  }

  return value;
}

export async function getUserPropertyValue({
  key,
  userId,
}: {
  key: UserPropertyKey;
  userId: string;
}) {
  const rows = await db
    .select({ value: schema.userProperties.value })
    .from(schema.userProperties)
    .where(
      and(
        eq(schema.userProperties.userId, userId),
        eq(schema.userProperties.key, key),
      ),
    )
    .limit(1);

  if (rows.length === 0) {
    return defaultUserPropertyValue(key);
  }

  return normalizeUserPropertyValue(key, rows[0]!.value);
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

  await db
    .insert(schema.userProperties)
    .values({
      userId,
      key,
      value: normalizedValue,
      updatedAt: new Date(),
    })
    .onConflictDoUpdate({
      target: [schema.userProperties.userId, schema.userProperties.key],
      set: {
        value: normalizedValue,
        updatedAt: new Date(),
      },
    });

  return normalizedValue;
}
