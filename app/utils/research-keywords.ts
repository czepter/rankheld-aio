/*
 * What the keyword research page derives from its data: the request of a
 * search, the filters and sort of a result, the twelve month bars and how the
 * figures read. Filtering and sorting run the export's own functions, so the
 * file holds the rows the table shows.
 */
import { filterRows, sortRows } from "~~/shared/exports/keyword-research";
import type {
  KeywordResearchFilter,
  KeywordResearchLimit,
  KeywordResearchRow,
  KeywordResearchSearchSummary,
  KeywordResearchSortKey,
  KeywordResearchSource,
  MonthlySearch,
} from "~~/shared/types/keyword-research";
import { adsKeywordProblem } from "~~/shared/utils/ads-keyword";
import type { SearchIntent } from "~~/shared/utils/search-intent";

export type ResearchForm = {
  seeds: string;
  locationCode: number | null;
  languageCode: string | null;
  limit: KeywordResearchLimit;
  source: KeywordResearchSource;
  clickstream: boolean;
  groupVariants: boolean;
};

export const emptyForm = (): ResearchForm => ({
  seeds: "",
  locationCode: null,
  languageCode: null,
  limit: 150,
  source: "auto",
  clickstream: false,
  groupVariants: true,
});

/** The terms of the box: one per line or separated by commas. */
export const seedTerms = (text: string): string[] => [
  ...new Set(
    text
      .split(/[\n,]/)
      .map((term) => term.trim())
      .filter(Boolean),
  ),
];

/** The body of estimate and run; an unpicked market is left to the server. */
export function searchBody(form: ResearchForm) {
  return {
    seeds: seedTerms(form.seeds),
    ...(form.locationCode === null ? {} : { locationCode: form.locationCode }),
    ...(form.languageCode === null ? {} : { languageCode: form.languageCode }),
    limit: form.limit,
    source: form.source,
    clickstream: form.clickstream,
    groupVariants: form.groupVariants,
  };
}

export type SearchBody = ReturnType<typeof searchBody>;

export function formOf(search: KeywordResearchSearchSummary): ResearchForm {
  return {
    seeds: search.seeds.join("\n"),
    locationCode: search.locationCode,
    languageCode: search.languageCode,
    limit: search.limit as KeywordResearchLimit,
    source: search.source,
    clickstream: search.clickstream,
    groupVariants: search.groupVariants,
  };
}

/* Ranges are picked as "min:max"; an open side is left empty. */
export const VOLUME_RANGES = ["10:", "50:", "100:", "1000:"] as const;
export const CPC_RANGES = [":1", "1:", "2:", "5:"] as const;
export const DIFFICULTY_RANGES = [":30", "31:60", "61:"] as const;

export function parseRange(value: string): { min?: number; max?: number } {
  const [min, max] = value.split(":");
  return {
    ...(min ? { min: Number(min) } : {}),
    ...(max ? { max: Number(max) } : {}),
  };
}

export type ResultFilters = {
  include: string;
  exclude: string;
  volume: string;
  cpc: string;
  difficulty: string;
  intent: string;
};

export const noFilters = (): ResultFilters => ({
  include: "",
  exclude: "",
  volume: "",
  cpc: "",
  difficulty: "",
  intent: "",
});

export function toExportFilter(filters: ResultFilters): KeywordResearchFilter {
  const volume = parseRange(filters.volume);
  const cpc = parseRange(filters.cpc);
  const difficulty = parseRange(filters.difficulty);
  const include = filters.include.trim();
  const exclude = filters.exclude.trim();
  return {
    ...(include ? { q: include } : {}),
    ...(exclude ? { exclude } : {}),
    ...(volume.min === undefined ? {} : { volumeMin: volume.min }),
    ...(volume.max === undefined ? {} : { volumeMax: volume.max }),
    ...(cpc.min === undefined ? {} : { cpcMin: cpc.min }),
    ...(cpc.max === undefined ? {} : { cpcMax: cpc.max }),
    ...(difficulty.min === undefined ? {} : { difficultyMin: difficulty.min }),
    ...(difficulty.max === undefined ? {} : { difficultyMax: difficulty.max }),
    ...(filters.intent ? { intent: [filters.intent as SearchIntent] } : {}),
  };
}

export type SortChoice = `${KeywordResearchSortKey}:${"asc" | "desc"}`;

export const SORT_CHOICES: SortChoice[] = [
  "volume:desc",
  "volume:asc",
  "cpc:desc",
  "cpc:asc",
  "competition:asc",
  "difficulty:asc",
  "difficulty:desc",
  "keyword:asc",
];

export function parseSort(choice: string) {
  const [key, direction] = choice.split(":");
  return {
    sort: key as KeywordResearchSortKey,
    direction: direction as "asc" | "desc",
  };
}

export function viewRows(
  rows: readonly KeywordResearchRow[],
  filters: ResultFilters,
  choice: string,
): KeywordResearchRow[] {
  const { sort, direction } = parseSort(choice);
  return sortRows(filterRows(rows, toExportFilter(filters)), sort, direction);
}

export type MonthBar = { month: number; label: string; value: number | null };

/** The latest twelve months, in calendar order; a month without data is empty. */
export function monthBars(
  searches: readonly MonthlySearch[] | null | undefined,
  locale: string,
): MonthBar[] {
  if (!searches?.length) return [];
  const latest = [...searches]
    .sort((a, b) => b.year - a.year || b.month - a.month)
    .slice(0, 12);
  const name = new Intl.DateTimeFormat(locale, {
    month: "narrow",
    timeZone: "UTC",
  });
  return Array.from({ length: 12 }, (_, index) => ({
    month: index + 1,
    label: name.format(new Date(Date.UTC(2000, index, 1))),
    value:
      latest.find((entry) => entry.month === index + 1)?.searchVolume ?? null,
  }));
}

const numberFormat = (locale: string, digits: number) =>
  new Intl.NumberFormat(locale, {
    minimumFractionDigits: digits,
    maximumFractionDigits: digits,
  });

/** A missing figure is an empty cell, a real 0 reads "0". */
export const formatFigure = (
  value: number | null | undefined,
  locale: string,
  digits = 0,
): string =>
  value === null || value === undefined
    ? ""
    : numberFormat(locale, digits).format(value);

export const formatUsdCpc = (
  value: number | null | undefined,
  locale: string,
): string =>
  value === null || value === undefined
    ? ""
    : new Intl.NumberFormat(locale, {
        style: "currency",
        currency: "USD",
      }).format(value);

/** `11.12., 14:05` */
export const formatShortStamp = (iso: string, locale: string): string =>
  new Intl.DateTimeFormat(locale, {
    day: "2-digit",
    month: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
  }).format(new Date(iso));

/** `04.12.2026, 16:40` */
export const formatStamp = (iso: string, locale: string): string =>
  new Intl.DateTimeFormat(locale, {
    day: "2-digit",
    month: "2-digit",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  }).format(new Date(iso));

/**
 * Why a row of a city search has no local volume, when the keyword itself is
 * the reason.
 */
export const localVolumeProblem = (row: KeywordResearchRow) =>
  row.volume === null ? adsKeywordProblem(row.normalizedKeyword) : null;

export type PageSlice<T> = {
  rows: T[];
  page: number;
  pages: number;
  from: number;
  to: number;
};

export function paginate<T>(
  rows: readonly T[],
  page: number,
  pageSize: number,
): PageSlice<T> {
  const pages = Math.max(1, Math.ceil(rows.length / pageSize));
  const current = Math.min(Math.max(1, page), pages);
  const start = (current - 1) * pageSize;
  const slice = rows.slice(start, start + pageSize);
  return {
    rows: slice,
    page: current,
    pages,
    from: rows.length === 0 ? 0 : start + 1,
    to: start + slice.length,
  };
}

/** `1 2 3 … 11`: the ends, the current page and its neighbours. */
export function pageNumbers(page: number, pages: number): (number | null)[] {
  if (pages <= 7) return Array.from({ length: pages }, (_, i) => i + 1);
  const wanted = new Set([1, pages, page - 1, page, page + 1]);
  if (page <= 3) [2, 3].forEach((n) => wanted.add(n));
  if (page >= pages - 2) [pages - 1, pages - 2].forEach((n) => wanted.add(n));
  const shown = [...wanted]
    .filter((n) => n >= 1 && n <= pages)
    .sort((a, b) => a - b);
  return shown.flatMap((n, i) =>
    i > 0 && n - shown[i - 1]! > 1 ? [null, n] : [n],
  );
}
