/**
 * The loaded rows of a domain research table (RANKH-171): stable row keys,
 * deduplication across loaded pages, and client-side sorting. Pure; nothing
 * here can cause a paid request.
 */
import type {
  DomainKeywordRow,
  DomainKeywordSortKey,
  DomainPageRow,
  DomainPageSortKey,
  DomainSort,
} from "../types/domain-research";

/** Stable identity of a keyword row across pages of the same loaded list. */
export function domainKeywordRowKey(
  row: Pick<DomainKeywordRow, "keyword">,
): string | null {
  const key = row.keyword.trim();
  return key === "" ? null : key;
}

/** Stable identity of a page row across pages of the same loaded list. */
export function domainPageRowKey(
  row: Pick<DomainPageRow, "url">,
): string | null {
  const key = row.url.trim();
  return key === "" ? null : key;
}

function uniqueByKey<Row>(
  rows: readonly Row[],
  keyOf: (row: Row) => string | null,
): Row[] {
  const seen = new Set<string>();
  return rows.filter((row) => {
    const key = keyOf(row);
    if (key === null) return true;
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

/**
 * Loaded keyword rows in their incoming order, each keyword once: a later
 * repeat from a shifted provider page is dropped.
 */
export function uniqueDomainKeywordRows(
  rows: readonly DomainKeywordRow[],
): DomainKeywordRow[] {
  return uniqueByKey(rows, domainKeywordRowKey);
}

/**
 * Loaded page rows in their incoming order, each page URL once: a later
 * repeat from a shifted provider page is dropped.
 */
export function uniqueDomainPageRows(
  rows: readonly DomainPageRow[],
): DomainPageRow[] {
  return uniqueByKey(rows, domainPageRowKey);
}

function numericValue(value: unknown): number | null {
  return typeof value === "number" && Number.isFinite(value) ? value : null;
}

function sortByGetter<Row>(
  rows: readonly Row[],
  dir: DomainSort<string>["dir"],
  valueOf: ((row: Row) => number | null) | undefined,
): Row[] {
  if (!valueOf) return [...rows];
  const factor = dir === "asc" ? 1 : -1;
  return rows
    .map((row, index) => ({ row, index, value: valueOf(row) }))
    .sort((a, b) => {
      if (a.value === null || b.value === null) {
        if (a.value === b.value) return a.index - b.index;
        return a.value === null ? 1 : -1;
      }
      if (a.value === b.value) return a.index - b.index;
      return (a.value < b.value ? -1 : 1) * factor;
    })
    .map((entry) => entry.row);
}

const KEYWORD_VALUE: Record<
  DomainKeywordSortKey,
  (row: DomainKeywordRow) => number | null
> = {
  traffic: (row) => numericValue(row.estimatedTraffic),
  rank: (row) => numericValue(row.rank),
  volume: (row) => numericValue(row.volume),
  difficulty: (row) => numericValue(row.difficulty),
  cpc: (row) => numericValue(row.cpc),
};

const PAGE_VALUE: Record<
  DomainPageSortKey,
  (row: DomainPageRow) => number | null
> = {
  traffic: (row) => numericValue(row.estimatedTraffic),
  keywordCount: (row) => numericValue(row.keywordCount),
};

/**
 * Sorts keyword rows by one column in the browser. Missing/null values go last
 * in both directions, equal values keep their incoming order, and an unknown
 * key returns a shallow copy in incoming order.
 */
export function sortDomainKeywordRows(
  rows: readonly DomainKeywordRow[],
  sort: DomainSort<string>,
): DomainKeywordRow[] {
  const getter = KEYWORD_VALUE[sort.key as DomainKeywordSortKey];
  return sortByGetter(rows, sort.dir, getter);
}

/**
 * Sorts page rows by one column in the browser. Missing/null values go last in
 * both directions, equal values keep their incoming order, and an unknown key
 * returns a shallow copy in incoming order.
 */
export function sortDomainPageRows(
  rows: readonly DomainPageRow[],
  sort: DomainSort<string>,
): DomainPageRow[] {
  const getter = PAGE_VALUE[sort.key as DomainPageSortKey];
  return sortByGetter(rows, sort.dir, getter);
}
