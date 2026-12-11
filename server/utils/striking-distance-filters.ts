import type { H3Event } from "h3";

import type { StrikingDistanceFilters } from "#server/services/performance/striking-distance-helpers";
import {
  getProjectPerformanceRequestFilters,
  normalizeProjectPerformanceRequestDateRange,
} from "#server/utils/project-performance-filters";

const firstString = (value: unknown) => {
  if (Array.isArray(value))
    return value.find((item): item is string => typeof item === "string");

  return typeof value === "string" ? value : undefined;
};

/**
 * The date range the caller named, or `{ startDate: null, endDate: null }`.
 *
 * The shared request filters hand back the 3-month range when the caller
 * names no valid one, which would hide the difference. This view has its own
 * default (28 days), so it has to know whether a range was actually given.
 * `normalizeProjectPerformanceRequestDateRange` returns a valid range
 * unchanged and replaces anything else with its default, so a result equal to
 * the input means the input was valid.
 */
export function explicitStrikingDistanceRange(
  rawStartDate: string | undefined,
  rawEndDate: string | undefined,
): { startDate: string | null; endDate: string | null } {
  if (!rawStartDate || !rawEndDate) return { startDate: null, endDate: null };

  const normalized = normalizeProjectPerformanceRequestDateRange({
    startDate: rawStartDate,
    endDate: rawEndDate,
  });

  return normalized.startDate === rawStartDate &&
    normalized.endDate === rawEndDate
    ? normalized
    : { startDate: null, endDate: null };
}

export function getStrikingDistanceRequestFilters(
  event: H3Event,
): StrikingDistanceFilters {
  const { country, compare, brand } =
    getProjectPerformanceRequestFilters(event);
  const query = getQuery(event);

  return {
    country,
    compare,
    brand,
    ...explicitStrikingDistanceRange(
      firstString(query.startDate),
      firstString(query.endDate),
    ),
  };
}
