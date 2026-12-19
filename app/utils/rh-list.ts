/*
 * Pure logic of the list pages: paging, the inline bar, unknown changes and
 * the footer texts. Pages are counted from 1.
 */
import {
  SECTION_FAILED,
  SECTION_LOADING,
  type SectionState,
} from "./section-state";
import { localeTag } from "~~/shared/utils/locale-tag";

export const RH_PAGE_SIZE = 25;

/** The query list endpoint never returns more rows than this. */
export const QUERY_LIST_CAP = 500;

export const NO_MATCH_TEXT = "Keine Treffer für diesen Filter.";

export const pageCount = (total: number, size: number) =>
  size > 0 ? Math.max(1, Math.ceil(total / size)) : 1;

/** The nearest page that exists: rows can shrink under the current one. */
export const clampPage = (page: number, total: number, size: number) =>
  Math.min(Math.max(1, Math.trunc(page) || 1), pageCount(total, size));

/** First and last row of a page, as a reader counts them. */
export function pageRange(page: number, total: number, size: number) {
  if (total <= 0) return { from: 0, to: 0 };
  const current = clampPage(page, total, size);
  const from = (current - 1) * size + 1;
  return { from, to: Math.min(total, current * size) };
}

/** Width of the inline bar in percent, against the largest loaded value. */
export function barPercent(value: number, max: number) {
  if (!(max > 0) || !(value > 0)) return 0;
  return Math.round(Math.min(1, value / max) * 1000) / 10;
}

export const largest = (values: readonly number[]) =>
  values.reduce((max, value) => (value > max ? value : max), 0);

export const sumOf = (values: readonly number[]) =>
  values.reduce((sum, value) => sum + value, 0);

/**
 * The queries, pages and page-group lists report 0 when there is nothing to
 * compare with, so 0 is shown like a missing change.
 */
export const knownChange = (change: number | null | undefined) =>
  typeof change === "number" && change !== 0 ? change : null;

/**
 * Why a ready table has no rows. "No data" is only said when the feed itself
 * is empty and no filter was part of the request.
 */
export const emptyRowsText = (options: {
  loaded: number;
  noData: string;
  /** A filter the server applied, such as the HTTP status. */
  serverFiltered?: boolean;
  noMatch?: string;
}) =>
  options.loaded > 0 || options.serverFiltered
    ? (options.noMatch ?? NO_MATCH_TEXT)
    : options.noData;

/** A count in a header sentence or tile; no number while not ready. */
export const readyCount = (
  state: SectionState,
  value: number,
  locale = "de",
) => (state === "ready" ? value.toLocaleString(localeTag(locale)) : "—");

/** Sort key of a position: an unknown one is not better than the first place. */
export const positionSortValue = (position: number | null | undefined) =>
  typeof position === "number" ? position : Number.MAX_SAFE_INTEGER;

/** The words of a list card; translated pages pass their own. */
export type RhListLabels = {
  loading: string;
  failed: string;
  pager: string;
  previous: string;
  next: string;
  range: (from: number, to: number, total: string) => string;
  /** What is read out for the sorted column; German without them. */
  sortAscending?: string;
  sortDescending?: string;
  /** The language of the total; German without it. */
  locale?: string;
};

export const RH_LIST_LABELS: RhListLabels = {
  loading: SECTION_LOADING,
  failed: SECTION_FAILED,
  pager: "Seiten der Liste",
  previous: "Vorherige Seite",
  next: "Nächste Seite",
  range: (from, to, total) => `${from}–${to} von ${total}`,
};
