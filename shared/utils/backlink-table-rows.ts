/**
 * The loaded rows of a backlink table (RANKH-170): what makes two rows the
 * same row, and the order the browser shows them in. Pure; nothing here can
 * cause a paid request.
 */
import type {
  BacklinkDomainRow,
  BacklinkExportTable,
  BacklinkLinkMode,
  BacklinkLinkRow,
  BacklinkPageRow,
} from "../types/backlink-tables";

type AnyRow = BacklinkLinkRow | BacklinkDomainRow | BacklinkPageRow;

/** The part of a view that decides what one row of the table is. */
export type BacklinkRowScope = {
  mode?: BacklinkLinkMode | null;
  sourceDomain?: string | null;
  sourceRootDomain?: string | null;
};

/**
 * What makes a row the same row in two answers; null when that cannot be told
 * (a missing or cut address), and such a row is always kept. One link per
 * domain is keyed by its domain, every other link by what it consists of.
 */
export function backlinkRowKey(
  table: BacklinkExportTable,
  scope: BacklinkRowScope,
  row: AnyRow,
): string | null {
  if (table === "referring_domains") {
    return (row as BacklinkDomainRow).domain;
  }
  if (table !== "links") {
    const page = row as BacklinkPageRow;
    return page.urlCut ? null : page.url;
  }
  const link = row as BacklinkLinkRow;
  if (
    scope.mode === "one_per_domain" &&
    !scope.sourceDomain &&
    !scope.sourceRootDomain
  ) {
    return link.sourceDomain;
  }
  if (link.sourceUrl === null || link.sourceUrlCut || link.targetUrlCut) {
    return null;
  }
  return JSON.stringify([
    link.sourceUrl,
    link.targetUrl,
    link.anchor,
    link.nofollow,
    link.rel,
    link.firstSeen,
  ]);
}

/**
 * The rows in their order, each row once: a later repeat of a key is dropped.
 * The provider's data can shift between two pages, so page n+1 may repeat a
 * row of page n.
 */
export function uniqueBacklinkRows<Row extends AnyRow>(
  table: BacklinkExportTable,
  scope: BacklinkRowScope,
  rows: readonly Row[],
): Row[] {
  const seen = new Set<string>();
  return rows.filter((row) => {
    const key = backlinkRowKey(table, scope, row);
    if (key === null) return true;
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

export type BacklinkRowSort = { key: string; dir: "asc" | "desc" };

/**
 * The rows by one column. A missing value goes last in both directions, equal
 * values keep the order they came in. The sort keys are fields of the row
 * (numbers, or ISO dates that sort as text); an unknown key keeps the order.
 */
export function sortBacklinkRows<Row extends object>(
  rows: readonly Row[],
  sort: BacklinkRowSort,
): Row[] {
  const factor = sort.dir === "asc" ? 1 : -1;
  const valueOf = (row: Row): number | string | null => {
    const value = (row as Record<string, unknown>)[sort.key];
    return typeof value === "number" || typeof value === "string"
      ? value
      : null;
  };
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
