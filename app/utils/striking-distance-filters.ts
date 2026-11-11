import {
  normalizeProjectPerformanceFilters,
  type ProjectPerformanceFilterQuery,
} from "~/utils/project-performance-filters";
import { defaultStrikingDistanceRange } from "~~/shared/utils/striking-distance";

const firstString = (value: ProjectPerformanceFilterQuery["startDate"]) =>
  (Array.isArray(value) ? value : [value]).find(
    (item): item is string => typeof item === "string",
  );

/**
 * Fills in the last 28 days when the URL names no valid date range.
 *
 * The shared performance filter falls back to three months, which is right
 * for the overview but not for this view. The shared file stays untouched; the
 * default is applied here, before `normalizeProjectPerformanceFilters`. A
 * range counts as valid when the shared normalizer returns it unchanged.
 */
export function withStrikingDistanceDefaultRange(
  query: ProjectPerformanceFilterQuery,
  today: Date = new Date(),
): ProjectPerformanceFilterQuery {
  const startDate = firstString(query.startDate)?.trim();
  const endDate = firstString(query.endDate)?.trim();

  if (startDate && endDate) {
    const normalized = normalizeProjectPerformanceFilters(
      { startDate, endDate },
      today,
    );

    if (normalized.startDate === startDate && normalized.endDate === endDate) {
      return query;
    }
  }

  return { ...query, ...defaultStrikingDistanceRange(today) };
}
