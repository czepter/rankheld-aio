/* The list of "Meine Maßnahmen": filters in the URL, grouping, sorting and the
   numbers of the tiles. Pure, so the page only wires it up. */
import {
  ACTIVE_MEASURE_STATUSES,
  MEASURE_PRIORITIES,
  type MeasureDto,
  type MeasurePriority,
  type MeasureStatus,
} from "~~/shared/types/measures";

import { formatCountDelta } from "~~/shared/utils/rh-delta";
import { keywordNoteKey } from "./keyword-detail-match";
import { shiftIsoDay } from "./iso-day";
import { percentSign } from "~~/shared/utils/locale-tag";
import { normalizePageUrl } from "./project-page-paths";
import { timestampIsoDay } from "~~/shared/utils/detail-format";
import { displayProjectRelativeUrl } from "./prototype-format";

/** `open` is the default: everything that still needs doing. */
export const MEASURE_STATUS_FILTERS = [
  "open",
  "planned",
  "in_progress",
  "suggested",
  "done",
  "dismissed",
  "all",
] as const;
export type MeasureStatusFilter = (typeof MEASURE_STATUS_FILTERS)[number];

export const MEASURE_SORTS = ["priority", "newest", "oldest"] as const;
export type MeasureSort = (typeof MEASURE_SORTS)[number];

/** Empty is "all", `none` is a measure without a priority. */
export type MeasurePriorityFilter = "" | "none" | MeasurePriority;

/** The groups of the list, in the order they are drawn. */
export const MEASURE_GROUP_ORDER = [
  "in_progress",
  "suggested",
  "planned",
  "done",
  "dismissed",
] as const satisfies readonly MeasureStatus[];

/** The days the "Erledigt" tile and the effect look back. */
export const MEASURE_RECENT_DAYS = 90;

export type MeasureFilters = {
  status: MeasureStatusFilter;
  /** Normalised with `keywordNoteKey`; empty is all. */
  keyword: string;
  /** Normalised with `normalizePageUrl`; empty is all. */
  page: string;
  priority: MeasurePriorityFilter;
  sort: MeasureSort;
  search: string;
};

export const DEFAULT_MEASURE_FILTERS: MeasureFilters = {
  status: "open",
  keyword: "",
  page: "",
  priority: "",
  sort: "priority",
  search: "",
};

const PRIORITY_RANK: Record<MeasurePriority, number> = {
  critical: 4,
  high: 3,
  medium: 2,
  low: 1,
};

type QueryValue = unknown;

const single = (value: QueryValue) =>
  (Array.isArray(value) ? value[0] : value) as unknown;

const text = (value: QueryValue) => {
  const first = single(value);
  return typeof first === "string" ? first.trim() : "";
};

const oneOf = <T extends string>(
  options: readonly T[],
  value: QueryValue,
): T | null => options.find((option) => option === text(value)) ?? null;

/**
 * The filters and the picked measure out of the route's query. Unknown values
 * fall back to the default, so a hand-edited address never breaks the page.
 */
export function parseMeasureQuery(query: Record<string, QueryValue>): {
  filters: Omit<MeasureFilters, "search">;
  measure: string | null;
} {
  const priority = text(query.priority);
  return {
    filters: {
      status: oneOf(MEASURE_STATUS_FILTERS, query.status) ?? "open",
      keyword: keywordNoteKey(text(query.keyword)),
      page: normalizePageUrl(text(query.page)),
      priority:
        priority === "none"
          ? "none"
          : (oneOf(MEASURE_PRIORITIES, priority) ?? ""),
      sort: oneOf(MEASURE_SORTS, query.sort) ?? "priority",
    },
    measure: text(query.measure) || null,
  };
}

/** The query of a set of filters; defaults and empty values are left out. */
export function measureQuery(
  filters: Omit<MeasureFilters, "search">,
  measure: string | null = null,
): Record<string, string> {
  const query: Record<string, string> = {};
  if (filters.status !== "open") query.status = filters.status;
  if (filters.keyword) query.keyword = filters.keyword;
  if (filters.page) query.page = filters.page;
  if (filters.priority) query.priority = filters.priority;
  if (filters.sort !== "priority") query.sort = filters.sort;
  if (measure) query.measure = measure;
  return query;
}

export const isActiveMeasure = (measure: Pick<MeasureDto, "status">) =>
  (ACTIVE_MEASURE_STATUSES as readonly MeasureStatus[]).includes(
    measure.status,
  );

export function matchesMeasure(measure: MeasureDto, filters: MeasureFilters) {
  const { status } = filters;
  if (status === "open") {
    if (!isActiveMeasure(measure)) return false;
  } else if (status !== "all" && measure.status !== status) {
    return false;
  }
  if (
    filters.keyword &&
    !measure.keywords.some(
      (keyword) => keywordNoteKey(keyword.text) === filters.keyword,
    )
  ) {
    return false;
  }
  if (
    filters.page &&
    !measure.pages.some((page) => normalizePageUrl(page.url) === filters.page)
  ) {
    return false;
  }
  if (filters.priority === "none" && measure.priority !== null) return false;
  if (
    filters.priority &&
    filters.priority !== "none" &&
    measure.priority !== filters.priority
  ) {
    return false;
  }
  const needle = filters.search.trim().toLowerCase();
  if (!needle) return true;
  return [
    measure.title,
    measure.description,
    ...measure.keywords.map((keyword) => keyword.text),
    ...measure.pages.map((page) => page.url),
  ]
    .join("\n")
    .toLowerCase()
    .includes(needle);
}

/** Newest first; the priority sort breaks its ties the same way. */
const newestFirst = (a: MeasureDto, b: MeasureDto) =>
  b.createdAt.localeCompare(a.createdAt);

export function sortMeasures(
  measures: readonly MeasureDto[],
  sort: MeasureSort,
): MeasureDto[] {
  const rank = (measure: MeasureDto) =>
    measure.priority ? PRIORITY_RANK[measure.priority] : 0;
  return [...measures].sort((a, b) => {
    if (sort === "oldest") return -newestFirst(a, b);
    if (sort === "priority") return rank(b) - rank(a) || newestFirst(a, b);
    return newestFirst(a, b);
  });
}

/**
 * What the list shows: the filtered measures, and the ones ticked off just now
 * even though the filter would hide them, until the filter changes.
 */
export function visibleMeasures(
  measures: readonly MeasureDto[],
  filters: MeasureFilters,
  held: Readonly<Record<string, MeasureStatus>>,
) {
  return sortMeasures(
    measures.filter(
      (measure) => matchesMeasure(measure, filters) || measure.id in held,
    ),
    filters.sort,
  );
}

export type MeasureGroup = { status: MeasureStatus; items: MeasureDto[] };

/** Groups in the fixed order, empty ones left out. A held measure sits in the
 *  group it had before it was ticked. */
export function groupMeasures(
  measures: readonly MeasureDto[],
  held: Readonly<Record<string, MeasureStatus>> = {},
): MeasureGroup[] {
  return MEASURE_GROUP_ORDER.map((status) => ({
    status,
    items: measures.filter(
      (measure) => (held[measure.id] ?? measure.status) === status,
    ),
  })).filter((group) => group.items.length > 0);
}

/** The day shown under "Seit": when it was done, else when it was created. */
export const measureSinceDay = (measure: MeasureDto) =>
  measure.status === "done" && measure.doneOn
    ? measure.doneOn
    : timestampIsoDay(measure.createdAt);

/** The first day the "last 90 days" include. */
export const recentSince = (today: string) =>
  shiftIsoDay(today, -(MEASURE_RECENT_DAYS - 1));

export const doneRecently = (
  measures: readonly MeasureDto[],
  today: string,
): MeasureDto[] =>
  measures.filter(
    (measure) =>
      measure.status === "done" &&
      measure.doneOn !== null &&
      measure.doneOn >= recentSince(today),
  );

export type MeasureTileCounts = {
  planned: number;
  inProgress: number;
  suggested: number;
  active: number;
  done: number;
};

export function tileCounts(
  measures: readonly MeasureDto[],
  today: string,
): MeasureTileCounts {
  const count = (status: MeasureStatus) =>
    measures.filter((measure) => measure.status === status).length;
  const planned = count("planned");
  const inProgress = count("in_progress");
  const suggested = count("suggested");
  return {
    planned,
    inProgress,
    suggested,
    active: planned + inProgress + suggested,
    done: doneRecently(measures, today).length,
  };
}

/**
 * The tile "Wirkung": clicks after against clicks before over the measures
 * done in the last 90 days whose 14 days are complete. Null without a basis.
 */
export function aggregateEffect(
  measures: readonly MeasureDto[],
  today: string,
): { before: number; after: number; percent: number } | null {
  let before = 0;
  let after = 0;
  for (const measure of doneRecently(measures, today)) {
    const clicks = measure.effect?.clicks;
    if (clicks?.status !== "complete") continue;
    if (clicks.before === null || clicks.after === null) continue;
    before += clicks.before;
    after += clicks.after;
  }
  if (before <= 0) return null;
  return {
    before,
    after,
    percent: Math.round(((after - before) / before) * 100),
  };
}

/** "+9 %", "−4 %", "±0 %". */
export const formatSignedPercent = (percent: number, locale = "de") =>
  `${formatCountDelta(percent, locale)}${percentSign(locale)}`;

export type DoneRange = "90" | "all";

/** The measures of the "Erledigt" panel, newest first. */
export function doneRows(
  measures: readonly MeasureDto[],
  range: DoneRange,
  today: string,
): MeasureDto[] {
  const done = measures.filter(
    (measure) => measure.status === "done" && measure.doneOn !== null,
  );
  const inRange = range === "all" ? done : doneRecently(done, today);
  return [...inRange].sort(
    (a, b) => b.doneOn!.localeCompare(a.doneOn!) || newestFirst(a, b),
  );
}

/** The days the clicks chart covers: the range, or all since the oldest. */
export function doneChartRange(
  rows: readonly MeasureDto[],
  range: DoneRange,
  today: string,
): { startDate: string; endDate: string } {
  const recent = recentSince(today);
  if (range === "90") return { startDate: recent, endDate: today };
  const oldest = rows.reduce(
    (min, row) => (row.doneOn! < min ? row.doneOn! : min),
    recent,
  );
  /* The overview request has no use for years; a year is plenty. */
  const floor = shiftIsoDay(today, -364);
  return {
    startDate: oldest < floor ? floor : shiftIsoDay(oldest, -7),
    endDate: today,
  };
}

export type MeasureOption = { value: string; label: string };

/** Every keyword of the measures once, by its normalised spelling. */
export function keywordOptions(
  measures: readonly MeasureDto[],
  selected = "",
): MeasureOption[] {
  const seen = new Map<string, string>();
  for (const measure of measures) {
    for (const keyword of measure.keywords) {
      const key = keywordNoteKey(keyword.text);
      if (key && !seen.has(key)) seen.set(key, keyword.text);
    }
  }
  /* A keyword from the address stays choosable although nothing uses it. */
  if (selected && !seen.has(selected)) seen.set(selected, selected);
  return [...seen]
    .map(([value, label]) => ({ value, label }))
    .sort((a, b) => a.label.localeCompare(b.label));
}

/** Every page of the measures once, labelled with `label(url)`. */
export function pageOptions(
  measures: readonly MeasureDto[],
  label: (url: string) => string,
  selected = "",
): MeasureOption[] {
  const seen = new Map<string, string>();
  for (const measure of measures) {
    for (const page of measure.pages) {
      const key = normalizePageUrl(page.url);
      if (key && !seen.has(key)) seen.set(key, label(page.url));
    }
  }
  if (selected && !seen.has(selected)) seen.set(selected, label(selected));
  return [...seen]
    .map(([value, text]) => ({ value, label: text }))
    .sort((a, b) => a.label.localeCompare(b.label));
}

/** A page as the measures show it: its path, the home page as host and slash. */
export function measurePageLabel(url: string, domain?: string | null) {
  const label = displayProjectRelativeUrl(url, domain);
  if (label !== "/") return label;
  try {
    return `${new URL(url).host.replace(/^www\./i, "")}/`;
  } catch {
    return label;
  }
}
