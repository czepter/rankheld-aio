import type { H3Event } from "h3";

const periodMonths = {
  "1m": 1,
  "3m": 3,
  "6m": 6,
  "12m": 12,
} as const;

type ProjectPerformancePeriod = keyof typeof periodMonths;

export type ProjectPerformanceRequestFilters = {
  period: ProjectPerformancePeriod;
  country: string;
  since: string;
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
  const rawPeriod = firstQueryValue(query.period);
  const period =
    rawPeriod && rawPeriod in periodMonths
      ? (rawPeriod as ProjectPerformancePeriod)
      : "3m";

  const rawCountry = firstQueryValue(query.country)?.trim().toLowerCase();
  const country =
    rawCountry && /^[a-z]{3}$/.test(rawCountry) ? rawCountry : "all";

  return {
    period,
    country,
    since: getProjectPerformanceSinceDate(period),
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

export function getProjectPerformanceSinceDate(
  period: ProjectPerformancePeriod,
  endDate: Date | string = new Date(),
) {
  const end = toUtcDate(endDate);
  const months = periodMonths[period];
  const targetMonthIndex = end.getUTCMonth() - months;
  const targetYear = end.getUTCFullYear() + Math.floor(targetMonthIndex / 12);
  const targetMonth = ((targetMonthIndex % 12) + 12) % 12;
  const targetDay = Math.min(
    end.getUTCDate(),
    daysInUtcMonth(targetYear, targetMonth),
  );
  const start = new Date(Date.UTC(targetYear, targetMonth, targetDay));
  start.setUTCDate(start.getUTCDate() + 1);

  return start.toISOString().split("T")[0] as string;
}
