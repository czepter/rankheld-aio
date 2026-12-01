export const PROJECT_PERFORMANCE_PERIODS = ["1m", "3m", "6m", "12m"] as const;

export const PROJECT_PERFORMANCE_SEARCH_TYPES = [
  "web",
  "image",
  "video",
  "news",
] as const;

export const PROJECT_PERFORMANCE_DEVICES = [
  "all",
  "desktop",
  "mobile",
  "tablet",
] as const;

export const PROJECT_PERFORMANCE_COMPARE_MODES = ["previous", "year"] as const;

export type ProjectPerformancePeriod =
  (typeof PROJECT_PERFORMANCE_PERIODS)[number];

export type ProjectPerformanceSearchType =
  (typeof PROJECT_PERFORMANCE_SEARCH_TYPES)[number];

export type ProjectPerformanceDevice =
  (typeof PROJECT_PERFORMANCE_DEVICES)[number];

export type ProjectPerformanceCompareMode =
  (typeof PROJECT_PERFORMANCE_COMPARE_MODES)[number];

export type ProjectPerformanceCountry = "all" | string;

export type ProjectPerformanceFilters = {
  searchType: ProjectPerformanceSearchType;
  country: ProjectPerformanceCountry;
  device: ProjectPerformanceDevice;
  startDate: string;
  endDate: string;
  compare: ProjectPerformanceCompareMode;
};

export type ProjectPerformanceFilterOption<T extends string = string> = {
  value: T;
  label: string;
};

export type ProjectPerformanceQueryValue =
  string | Array<string | null> | null | undefined;

export type ProjectPerformanceFilterQuery = Partial<
  Record<keyof ProjectPerformanceFilters, ProjectPerformanceQueryValue>
>;

export type ProjectPerformanceQuery = Record<
  keyof ProjectPerformanceFilters,
  string
>;

export type ProjectPerformanceDateRange = {
  start: string;
  end: string;
};

export const DEFAULT_PROJECT_PERFORMANCE_PERIOD = "3m" as const;

export const DEFAULT_PROJECT_PERFORMANCE_FILTERS = {
  searchType: "web",
  country: "all",
  device: "all",
  compare: "previous",
} as const satisfies Omit<ProjectPerformanceFilters, "startDate" | "endDate">;

export const PROJECT_PERFORMANCE_PERIOD_OPTIONS = [
  { value: "1m", label: "Letzter Monat" },
  { value: "3m", label: "Letzte 3 Monate" },
  { value: "6m", label: "Letzte 6 Monate" },
  { value: "12m", label: "Letzte 12 Monate" },
] as const satisfies readonly ProjectPerformanceFilterOption<ProjectPerformancePeriod>[];

export const PROJECT_PERFORMANCE_SEARCH_TYPE_OPTIONS = [
  { value: "web", label: "Web" },
  { value: "image", label: "Bilder" },
  { value: "video", label: "Video" },
  { value: "news", label: "News" },
] as const satisfies readonly ProjectPerformanceFilterOption<ProjectPerformanceSearchType>[];

export const PROJECT_PERFORMANCE_COUNTRY_OPTIONS = [
  { value: "all", label: "Alle Länder" },
  { value: "deu", label: "Deutschland" },
  { value: "aut", label: "Österreich" },
  { value: "che", label: "Schweiz" },
  { value: "usa", label: "USA" },
] as const satisfies readonly ProjectPerformanceFilterOption[];

/** The country options with their names in the app's language. */
export const translatedCountryOptions = (t: (key: string) => string) =>
  PROJECT_PERFORMANCE_COUNTRY_OPTIONS.map(({ value }) => ({
    value,
    label: t(`detail.filters.country.${value}`),
  }));

export const PROJECT_PERFORMANCE_DEVICE_OPTIONS = [
  { value: "all", label: "Alle Geräte" },
  { value: "desktop", label: "Desktop" },
  { value: "mobile", label: "Mobil" },
  { value: "tablet", label: "Tablet" },
] as const satisfies readonly ProjectPerformanceFilterOption<ProjectPerformanceDevice>[];

const PROJECT_PERFORMANCE_PERIOD_MONTHS = {
  "1m": 1,
  "3m": 3,
  "6m": 6,
  "12m": 12,
} as const satisfies Record<ProjectPerformancePeriod, number>;

function normalizeEnumValue<T extends string>(
  value: ProjectPerformanceQueryValue,
  allowedValues: readonly T[],
  fallback: T,
): T {
  const values = Array.isArray(value) ? value : [value];

  for (const rawValue of values) {
    if (typeof rawValue !== "string") continue;

    const normalizedValue = rawValue.trim().toLowerCase();

    if (allowedValues.includes(normalizedValue as T)) {
      return normalizedValue as T;
    }
  }

  return fallback;
}

function normalizeCountryValue(
  value: ProjectPerformanceQueryValue,
): ProjectPerformanceCountry {
  const values = Array.isArray(value) ? value : [value];

  for (const rawValue of values) {
    if (typeof rawValue !== "string") continue;

    const normalizedValue = rawValue.trim().toLowerCase();

    if (normalizedValue === "all" || /^[a-z]{3}$/.test(normalizedValue)) {
      return normalizedValue;
    }
  }

  return DEFAULT_PROJECT_PERFORMANCE_FILTERS.country;
}

function normalizeIsoDateValue(
  value: ProjectPerformanceQueryValue,
): string | null {
  const values = Array.isArray(value) ? value : [value];

  for (const rawValue of values) {
    if (typeof rawValue !== "string") continue;

    const normalizedValue = rawValue.trim();
    const date = utcDateFromIsoDate(normalizedValue);

    if (date) {
      return normalizedValue;
    }
  }

  return null;
}

export function normalizeProjectPerformanceFilters(
  query: ProjectPerformanceFilterQuery,
  today = new Date(),
): ProjectPerformanceFilters {
  const defaultRange = getProjectPerformancePeriodDateRange(
    DEFAULT_PROJECT_PERFORMANCE_PERIOD,
    today,
  );
  const startDate = normalizeIsoDateValue(query.startDate);
  const endDate = normalizeIsoDateValue(query.endDate);
  const hasValidDateRange =
    startDate !== null && endDate !== null && startDate <= endDate;

  return {
    searchType: normalizeEnumValue(
      query.searchType,
      PROJECT_PERFORMANCE_SEARCH_TYPES,
      DEFAULT_PROJECT_PERFORMANCE_FILTERS.searchType,
    ),
    country: normalizeCountryValue(query.country),
    device: normalizeEnumValue(
      query.device,
      PROJECT_PERFORMANCE_DEVICES,
      DEFAULT_PROJECT_PERFORMANCE_FILTERS.device,
    ),
    startDate: hasValidDateRange ? startDate : defaultRange.start,
    endDate: hasValidDateRange ? endDate : defaultRange.end,
    compare: normalizeEnumValue(
      query.compare,
      PROJECT_PERFORMANCE_COMPARE_MODES,
      DEFAULT_PROJECT_PERFORMANCE_FILTERS.compare,
    ),
  };
}

export function projectPerformanceFiltersToQuery(
  filters: ProjectPerformanceFilterQuery,
  today = new Date(),
): ProjectPerformanceQuery {
  const normalizedFilters = normalizeProjectPerformanceFilters(filters, today);

  return {
    searchType: normalizedFilters.searchType,
    country: normalizedFilters.country,
    device: normalizedFilters.device,
    startDate: normalizedFilters.startDate,
    endDate: normalizedFilters.endDate,
    compare: normalizedFilters.compare,
  };
}

function toIsoDate(date: Date): string {
  return date.toISOString().slice(0, 10);
}

function utcDateFromIsoDate(value: string): Date | null {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return null;

  const date = new Date(`${value}T00:00:00.000Z`);

  return Number.isNaN(date.getTime()) || toIsoDate(date) !== value
    ? null
    : date;
}

function daysInUtcMonth(year: number, month: number) {
  return new Date(Date.UTC(year, month + 1, 0)).getUTCDate();
}

function subtractUtcCalendarMonthsInclusive(date: Date, months: number): Date {
  const targetMonthIndex = date.getUTCMonth() - months;
  const targetYear = date.getUTCFullYear() + Math.floor(targetMonthIndex / 12);
  const targetMonth = ((targetMonthIndex % 12) + 12) % 12;
  const targetDay = Math.min(
    date.getUTCDate(),
    daysInUtcMonth(targetYear, targetMonth),
  );
  const result = new Date(Date.UTC(targetYear, targetMonth, targetDay));
  result.setUTCDate(result.getUTCDate() + 1);

  return result;
}

export function getProjectPerformancePeriodDateRange(
  period: ProjectPerformancePeriod,
  today = new Date(),
): ProjectPerformanceDateRange {
  const end = new Date(
    Date.UTC(today.getUTCFullYear(), today.getUTCMonth(), today.getUTCDate()),
  );

  return {
    start: toIsoDate(
      subtractUtcCalendarMonthsInclusive(
        end,
        PROJECT_PERFORMANCE_PERIOD_MONTHS[period],
      ),
    ),
    end: toIsoDate(end),
  };
}

export function getProjectPerformancePeriodFromDateRange(
  range: ProjectPerformanceDateRange,
  today = new Date(),
): ProjectPerformancePeriod | null {
  const start = utcDateFromIsoDate(range.start);
  const end = utcDateFromIsoDate(range.end);

  if (!start || !end || toIsoDate(end) !== toIsoDate(today)) {
    return null;
  }

  return (
    PROJECT_PERFORMANCE_PERIOD_OPTIONS.find((option) => {
      const optionRange = getProjectPerformancePeriodDateRange(
        option.value,
        today,
      );

      return optionRange.start === range.start && optionRange.end === range.end;
    })?.value ?? null
  );
}
