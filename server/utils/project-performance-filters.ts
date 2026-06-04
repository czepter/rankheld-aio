import type { H3Event } from "h3";

const periodDays = {
  "1m": 30,
  "3m": 90,
  "6m": 180,
  "12m": 365,
} as const;

type ProjectPerformancePeriod = keyof typeof periodDays;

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
    rawPeriod && rawPeriod in periodDays
      ? (rawPeriod as ProjectPerformancePeriod)
      : "3m";

  const rawCountry = firstQueryValue(query.country)?.trim().toLowerCase();
  const country =
    rawCountry && /^[a-z]{3}$/.test(rawCountry) ? rawCountry : "all";

  const sinceDate = new Date();
  sinceDate.setDate(sinceDate.getDate() - periodDays[period]);

  return {
    period,
    country,
    since: sinceDate.toISOString().split("T")[0] as string,
  };
}
