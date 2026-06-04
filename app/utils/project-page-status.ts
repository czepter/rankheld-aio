import type { PageStatusDistribution } from "~/composables/useProjectData";

export type HttpStatusFilter = keyof PageStatusDistribution;

const httpStatusFilters = new Set<HttpStatusFilter>([
  "2xx",
  "3xx",
  "4xx",
  "5xx",
  "unknown",
]);

export function normalizeHttpStatusFilter(
  value: unknown,
): HttpStatusFilter | null {
  return typeof value === "string" &&
    httpStatusFilters.has(value as HttpStatusFilter)
    ? (value as HttpStatusFilter)
    : null;
}

export function httpStatusBucket(
  statusCode: number | null | undefined,
): HttpStatusFilter {
  if (typeof statusCode !== "number") return "unknown";
  if (statusCode >= 200 && statusCode < 300) return "2xx";
  if (statusCode >= 300 && statusCode < 400) return "3xx";
  if (statusCode >= 400 && statusCode < 500) return "4xx";
  if (statusCode >= 500 && statusCode < 600) return "5xx";
  return "unknown";
}

export function pageMatchesHttpStatus(
  page: { statusCode?: number | null },
  filter: HttpStatusFilter | null,
) {
  return filter === null || httpStatusBucket(page.statusCode) === filter;
}
