/* The drivers of one day: grouped by page, and the biggest moves. */

export type DayDriverRow = {
  query: string;
  /** The database's own page number, not the id of a page route. */
  pageId: number | null;
  pageUrl: string | null;
  clicks: number;
  clicksDelta7d: number;
  impressions: number;
  impressionsDelta7d: number;
  ctr: number;
  isAnonymized: boolean;
};

export type DayDetails = {
  date: string;
  rows: DayDriverRow[];
  summary: {
    clicks: number;
    clicksDelta7d: number;
    impressions: number;
    impressionsDelta7d: number;
    ctr: number;
    position: number | null;
  };
};

export function isIsoDay(value: string) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const date = new Date(`${value}T00:00:00.000Z`);
  return !Number.isNaN(date.getTime()) && date.toISOString().startsWith(value);
}

/** A day the property has nothing about; its zeros are not measurements. */
export const isEmptyDay = (details: DayDetails) =>
  details.rows.length === 0 &&
  details.summary.clicks === 0 &&
  details.summary.impressions === 0;

export function groupDriversByPage(rows: readonly DayDriverRow[]) {
  const groups = new Map<
    string,
    {
      key: string;
      pageUrl: string | null;
      isAnonymized: boolean;
      queries: DayDriverRow[];
      clicks: number;
      clicksDelta7d: number;
      impressions: number;
      impressionsDelta7d: number;
    }
  >();
  for (const row of rows) {
    const key = row.pageUrl ?? (row.isAnonymized ? "anonymized" : "all-pages");
    const group = groups.get(key) ?? {
      key,
      pageUrl: row.pageUrl,
      isAnonymized: row.isAnonymized,
      queries: [],
      clicks: 0,
      clicksDelta7d: 0,
      impressions: 0,
      impressionsDelta7d: 0,
    };
    group.queries.push(row);
    group.clicks += row.clicks;
    group.clicksDelta7d += row.clicksDelta7d;
    group.impressions += row.impressions;
    group.impressionsDelta7d += row.impressionsDelta7d;
    groups.set(key, group);
  }
  return [...groups.values()];
}

/** The largest gain and loss in clicks against the 7 days before, if any. */
export function clickExtremes(rows: readonly DayDriverRow[]) {
  const sorted = [...rows].sort((a, b) => b.clicksDelta7d - a.clicksDelta7d);
  const first = sorted[0];
  const last = sorted.at(-1);
  return {
    gain: first && first.clicksDelta7d > 0 ? first : null,
    loss: last && last.clicksDelta7d < 0 ? last : null,
  };
}

export type DriverSortKey =
  "label" | "clicks" | "clicksDelta7d" | "impressions" | "impressionsDelta7d";
export type DriverSort = { key: DriverSortKey; dir: "asc" | "desc" };

/** The state after a click on a header: text starts a to z, numbers biggest first. */
export function nextDriverSort(
  current: DriverSort | null,
  key: DriverSortKey,
): DriverSort {
  if (current?.key === key) {
    return { key, dir: current.dir === "asc" ? "desc" : "asc" };
  }
  return { key, dir: key === "label" ? "asc" : "desc" };
}

/** A copy in the chosen order; ties keep the incoming order. */
export function sortByDriverKey<T extends Record<DriverSortKey, unknown>>(
  items: readonly T[],
  sort: DriverSort | null,
): T[] {
  if (!sort) return [...items];
  const sign = sort.dir === "asc" ? 1 : -1;
  return items
    .map((item, index) => ({ item, index }))
    .sort((a, b) => {
      const left = a.item[sort.key];
      const right = b.item[sort.key];
      const order =
        typeof left === "number" && typeof right === "number"
          ? left - right
          : String(left).localeCompare(String(right), "de", {
              numeric: true,
              sensitivity: "base",
            });
      return order === 0 ? a.index - b.index : order * sign;
    })
    .map(({ item }) => item);
}
