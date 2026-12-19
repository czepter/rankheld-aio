import {
  isSearchPerformanceSource,
  type SearchPerformanceSource,
} from "~~/shared/utils/search-performance-sources";

/** `?source=`: `google` unless the value names another source. */
export function parseSearchPerformanceSource(
  value: unknown,
): SearchPerformanceSource {
  const first = Array.isArray(value) ? value[0] : value;
  return isSearchPerformanceSource(first) ? first : "google";
}
