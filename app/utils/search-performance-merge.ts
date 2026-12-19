/*
 * Google and Bing side by side. Pure functions, no fetching: the page asks
 * both sources and hands the answers here.
 *
 * Two rules hold everywhere in this file:
 * - A position is never combined across sources; the two sides stay apart.
 * - A figure a source did not report is `null`, never 0.
 */

import {
  searchPerformancePageKey,
  searchPerformanceQueryKey,
} from "~~/shared/utils/search-performance-sources";

/** One joined row: a side is null when that source has nothing for it. */
export type SourceMergedRow<G, B> = {
  key: string;
  /** The text to show: the Google spelling when there is one. */
  label: string;
  google: G | null;
  bing: B | null;
};

/** Keeps the first of several rows with the same key. */
function indexByKey<T>(rows: readonly T[], keyOf: (row: T) => string) {
  const index = new Map<string, T>();
  for (const row of rows) {
    const key = keyOf(row);
    if (!index.has(key)) index.set(key, row);
  }
  return index;
}

/**
 * Joins two lists on a key. Order: the Google rows as served, then the rows
 * only Bing has in Bing's order. A row exists if either source has it.
 */
export function mergeRowsByKey<G, B>(
  google: readonly G[],
  bing: readonly B[],
  keys: {
    google: (row: G) => string;
    bing: (row: B) => string;
    label: (row: { google: G | null; bing: B | null }) => string;
  },
): SourceMergedRow<G, B>[] {
  const bingByKey = indexByKey(bing, keys.bing);
  const seen = new Set<string>();
  const rows: SourceMergedRow<G, B>[] = [];

  for (const row of google) {
    const key = keys.google(row);
    if (seen.has(key)) continue;
    seen.add(key);
    const pair = { google: row, bing: bingByKey.get(key) ?? null };
    rows.push({ key, label: keys.label(pair), ...pair });
  }
  for (const [key, row] of bingByKey) {
    if (seen.has(key)) continue;
    seen.add(key);
    const pair = { google: null, bing: row };
    rows.push({ key, label: keys.label(pair), ...pair });
  }
  return rows;
}

/** One row per normalized query, Google and Bing side by side. */
export function mergeQueryRows<
  G extends { query: string },
  B extends { query: string },
>(google: readonly G[], bing: readonly B[]): SourceMergedRow<G, B>[] {
  return mergeRowsByKey(google, bing, {
    google: (row) => searchPerformanceQueryKey(row.query),
    bing: (row) => searchPerformanceQueryKey(row.query),
    label: ({ google: g, bing: b }) => (g ?? b)!.query,
  });
}

export type MergedPageRow<G, B> = SourceMergedRow<G, B> & {
  /** The project page to open; null for a Bing URL that matches none. */
  pageId: string | null;
};

/**
 * One row per page. A Bing row meets a Google row on the page it belongs to
 * (`pageId` = the Google row's id), else on the normalized URL. A Bing URL
 * that matches nothing stays its own row and has no detail link.
 */
export function mergePageRows<
  G extends { id: string; url: string },
  B extends { url: string; pageId: string | null },
>(google: readonly G[], bing: readonly B[]): MergedPageRow<G, B>[] {
  const googleKeyById = new Map<string, string>();
  for (const row of google) {
    googleKeyById.set(row.id, searchPerformancePageKey(row.url));
  }
  const bingKeyOf = (row: B) =>
    (row.pageId ? googleKeyById.get(row.pageId) : undefined) ??
    searchPerformancePageKey(row.url);

  /* Several raw URLs can resolve to one page: their figures add up. */
  const collapsed = new Map<string, B>();
  for (const row of bing) {
    const key = bingKeyOf(row);
    const first = collapsed.get(key);
    collapsed.set(key, first ? addBingRows(first, row) : row);
  }
  const keyByRow = new Map<B, string>();
  for (const [key, row] of collapsed) keyByRow.set(row, key);

  const rows = mergeRowsByKey(google, [...collapsed.values()], {
    google: (row) => searchPerformancePageKey(row.url),
    bing: (row) => keyByRow.get(row)!,
    label: ({ google: g, bing: b }) => (g ?? b)!.url,
  });
  return rows.map((row) => ({
    ...row,
    pageId: row.google?.id ?? row.bing?.pageId ?? null,
  }));
}

type MaybeMetrics = {
  clicks?: number;
  impressions?: number;
  ctr?: number;
  position?: number | null;
  change?: number | null;
};

/**
 * Two Bing rows of one page: clicks and impressions add, the click rate is
 * recomputed from the sums, the position is impression-weighted and the
 * change is dropped (two moves do not make one).
 */
function addBingRows<B extends { url: string }>(a: B, b: B): B {
  const x = a as B & MaybeMetrics;
  const y = b as B & MaybeMetrics;
  if (typeof x.clicks !== "number" || typeof y.clicks !== "number") return a;
  const clicks = x.clicks + y.clicks;
  const impressions = (x.impressions ?? 0) + (y.impressions ?? 0);
  const merged: B & MaybeMetrics = { ...x, clicks, impressions };
  if ("ctr" in x) {
    merged.ctr =
      impressions > 0 ? Math.round((clicks / impressions) * 10000) / 100 : 0;
  }
  if ("position" in x) {
    const px = x.position ?? null;
    const py = y.position ?? null;
    const wx = x.impressions ?? 0;
    const wy = y.impressions ?? 0;
    merged.position =
      px !== null && py !== null && wx + wy > 0
        ? Math.round(((px * wx + py * wy) / (wx + wy)) * 100) / 100
        : (px ?? py);
  }
  if ("change" in x) merged.change = null;
  return merged;
}

/** One row per keyword group, joined on the group id. */
export function mergeGroupRows<
  G extends { id: string; name: string },
  B extends { groupId: string },
>(google: readonly G[], bing: readonly B[]): SourceMergedRow<G, B>[] {
  return mergeRowsByKey(google, bing, {
    google: (row) => row.id,
    bing: (row) => row.groupId,
    label: ({ google: g }) => g?.name ?? "",
  });
}
