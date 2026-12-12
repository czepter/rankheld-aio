import type { H3Event } from "h3";

import {
  GSC_BRAND_FILTERS,
  type GscBrandFilter,
} from "~~/shared/utils/gsc-filter-support";

const periodMonths = {
  "1m": 1,
  "3m": 3,
  "6m": 6,
  "12m": 12,
} as const;
type ProjectPerformanceCompareMode = "previous" | "year";

export type ProjectPerformanceRequestFilters = {
  country: string;
  startDate: string;
  endDate: string;
  compare: ProjectPerformanceCompareMode;
  /**
   * Brand filter of the query-level views (RANKH-62). Absent means `all`;
   * only requests that can carry it set it.
   */
  brand?: GscBrandFilter;
};

function firstQueryValue(value: unknown) {
  if (Array.isArray(value))
    return value.find((item) => typeof item === "string");
  return typeof value === "string" ? value : undefined;
}

export function getProjectPerformanceRequestFilters(
  event: H3Event,
): ProjectPerformanceRequestFilters {
  const query = getQuery(event);
  const rawCountry = firstQueryValue(query.country)?.trim().toLowerCase();
  const country =
    rawCountry && /^[a-z]{3}$/.test(rawCountry) ? rawCountry : "all";
  const dateRange = normalizeProjectPerformanceRequestDateRange({
    startDate: firstQueryValue(query.startDate),
    endDate: firstQueryValue(query.endDate),
  });
  const rawCompare = firstQueryValue(query.compare);
  const compare: ProjectPerformanceCompareMode =
    rawCompare === "year" ? "year" : "previous";

  const rawBrand = firstQueryValue(query.brand);
  const brand: GscBrandFilter = GSC_BRAND_FILTERS.includes(
    rawBrand as GscBrandFilter,
  )
    ? (rawBrand as GscBrandFilter)
    : "all";

  return {
    country,
    ...dateRange,
    compare,
    brand,
  };
}

type ProjectPerformanceRequestDateRangeQuery = {
  endDate?: string;
  startDate?: string;
};

function isIsoDate(value: string) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;

  const date = new Date(`${value}T00:00:00.000Z`);

  return (
    !Number.isNaN(date.getTime()) && date.toISOString().slice(0, 10) === value
  );
}

export function normalizeProjectPerformanceRequestDateRange(
  query: ProjectPerformanceRequestDateRangeQuery,
  fallbackEndDate: Date | string = new Date(),
) {
  if (
    query.startDate &&
    query.endDate &&
    isIsoDate(query.startDate) &&
    isIsoDate(query.endDate) &&
    query.startDate <= query.endDate
  ) {
    return {
      startDate: query.startDate,
      endDate: query.endDate,
    };
  }

  return getProjectPerformanceDefaultDateRange(fallbackEndDate);
}

function toIsoDate(date: Date) {
  return date.toISOString().split("T")[0] as string;
}

function subtractUtcYear(value: string) {
  const date = toUtcDate(value);
  const targetYear = date.getUTCFullYear() - 1;
  const targetMonth = date.getUTCMonth();
  const targetDay = Math.min(
    date.getUTCDate(),
    daysInUtcMonth(targetYear, targetMonth),
  );

  return toIsoDate(new Date(Date.UTC(targetYear, targetMonth, targetDay)));
}

export function getProjectPerformanceComparisonDateRange(
  filters: Pick<
    ProjectPerformanceRequestFilters,
    "compare" | "endDate" | "startDate"
  >,
) {
  if (filters.compare === "year") {
    return {
      startDate: subtractUtcYear(filters.startDate),
      endDate: subtractUtcYear(filters.endDate),
    };
  }

  const start = toUtcDate(filters.startDate);
  const end = toUtcDate(filters.endDate);
  const dayCount =
    Math.floor((end.getTime() - start.getTime()) / (24 * 60 * 60 * 1000)) + 1;
  const previousEnd = new Date(start);
  previousEnd.setUTCDate(previousEnd.getUTCDate() - 1);
  const previousStart = new Date(previousEnd);
  previousStart.setUTCDate(previousStart.getUTCDate() - dayCount + 1);

  return {
    startDate: toIsoDate(previousStart),
    endDate: toIsoDate(previousEnd),
  };
}

function toUtcDate(value: Date | string) {
  if (typeof value === "string") {
    return new Date(`${value}T00:00:00.000Z`);
  }

  return new Date(
    Date.UTC(value.getUTCFullYear(), value.getUTCMonth(), value.getUTCDate()),
  );
}

function daysInUtcMonth(year: number, month: number) {
  return new Date(Date.UTC(year, month + 1, 0)).getUTCDate();
}

export function getProjectPerformanceDefaultDateRange(
  endDate: Date | string = new Date(),
) {
  const end = toUtcDate(endDate);
  const months = periodMonths["3m"];
  const targetMonthIndex = end.getUTCMonth() - months;
  const targetYear = end.getUTCFullYear() + Math.floor(targetMonthIndex / 12);
  const targetMonth = ((targetMonthIndex % 12) + 12) % 12;
  const targetDay = Math.min(
    end.getUTCDate(),
    daysInUtcMonth(targetYear, targetMonth),
  );
  const start = new Date(Date.UTC(targetYear, targetMonth, targetDay));
  start.setUTCDate(start.getUTCDate() + 1);

  return {
    startDate: toIsoDate(start),
    endDate: toIsoDate(end),
  };
}
