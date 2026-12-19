import { getQuery, type H3Event } from "h3";

import {
  isSearchPerformanceSource,
  type SearchPerformanceSource,
} from "~~/shared/utils/search-performance-sources";

/** `?source=` of the combined routes; absent or unknown reads as `google`. */
export function getSearchPerformanceSource(
  event: H3Event,
): SearchPerformanceSource {
  const raw = getQuery(event).source;
  const value = Array.isArray(raw) ? raw[0] : raw;
  return isSearchPerformanceSource(value) ? value : "google";
}
