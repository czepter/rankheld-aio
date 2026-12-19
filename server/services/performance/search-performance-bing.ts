import * as bingPageWeeklyRepo from "#server/repositories/bing-page-weekly.repo";
import * as bingQueryWeeklyRepo from "#server/repositories/bing-query-weekly.repo";
import * as bingTrafficDailyRepo from "#server/repositories/bing-traffic-daily.repo";
import {
  summarizeWeeks,
  weekLookbackStart,
  wholeWeekAnchorBounds,
  type WeekSummary,
} from "#server/services/bing/aggregate";
import {
  mergeKeyStats,
  type KeyStat,
  type WeeklyKeyRow,
} from "#server/services/performance/search-performance-combine";
import { pageIdentityKey } from "#server/utils/project-pages";
import { normalizeProjectKeywordQuery } from "~~/shared/utils/keyword-query-normalize";

export type WeeklyBounds = { from: string; to: string };

export type BingWindow = {
  bounds: WeeklyBounds | null;
  traffic: Array<{ date: string; clicks: number; impressions: number }>;
  /** Sums of the weekly query rows over the whole weeks. */
  weekly: {
    clicks: number;
    impressions: number;
    position: number | null;
  } | null;
  queries: Map<string, KeyStat>;
  pages: Map<string, KeyStat>;
  /** The URL as Bing sent it, per page key. */
  pageUrls: Map<string, string>;
  /** Every raw spelling Bing used, to look the keys up in Google. */
  queryLookupKeys: string[];
  pageLookupKeys: string[];
};

export const normalizeQueryKey = (query: string): string | null => {
  const key = normalizeProjectKeywordQuery(query);
  return key === "" ? null : key;
};

export const normalizePageKey = (url: string): string | null =>
  pageIdentityKey(url) ?? (url.trim() === "" ? null : url);

/**
 * The spellings a Google row of the same page identity can carry: the other
 * scheme, a lower case host, and each with or without the trailing slash.
 */
export function pageLookupVariants(url: string): string[] {
  const bases = new Set<string>([url]);
  const lowered = url.replace(
    /^([a-z][a-z0-9+.-]*:\/\/)([^/?#]*)/i,
    (_match, scheme: string, host: string) => `${scheme}${host.toLowerCase()}`,
  );
  bases.add(lowered);
  for (const base of [...bases]) {
    if (/^https:\/\//i.test(base)) {
      bases.add(base.replace(/^https:/i, "http:"));
    } else if (/^http:\/\//i.test(base)) {
      bases.add(base.replace(/^http:/i, "https:"));
    }
  }
  const variants = new Set<string>();
  for (const base of bases) {
    variants.add(base);
    if (base.endsWith("/")) variants.add(base.replace(/\/+$/, ""));
    else if (!/[?#]/.test(base)) variants.add(`${base}/`);
  }
  return [...variants];
}

export async function loadBingWindow(
  siteId: number,
  startDate: string,
  endDate: string,
): Promise<BingWindow> {
  const bounds = wholeWeekAnchorBounds(startDate, endDate);
  const traffic = await bingTrafficDailyRepo.range(siteId, startDate, endDate);

  if (!bounds) {
    return {
      bounds,
      traffic: traffic.map((row) => ({
        date: row.date,
        clicks: row.clicks,
        impressions: row.impressions,
      })),
      weekly: null,
      queries: new Map(),
      pages: new Map(),
      pageUrls: new Map(),
      queryLookupKeys: [],
      pageLookupKeys: [],
    };
  }

  const [weekly, queryRows, pageRows] = await Promise.all([
    bingQueryWeeklyRepo.totals(siteId, bounds.from, bounds.to),
    bingQueryWeeklyRepo.keyStats(siteId, bounds.from, bounds.to),
    bingPageWeeklyRepo.keyStats(siteId, bounds.from, bounds.to),
  ]);

  const pageUrls = new Map<string, string>();
  for (const row of pageRows) {
    const key = normalizePageKey(row.key);
    if (key && !pageUrls.has(key)) pageUrls.set(key, row.key);
  }

  const queries = mergeKeyStats(queryRows, normalizeQueryKey);
  return {
    bounds,
    traffic: traffic.map((row) => ({
      date: row.date,
      clicks: row.clicks,
      impressions: row.impressions,
    })),
    weekly: {
      clicks: weekly.clicks,
      impressions: weekly.impressions,
      position: weekly.impressionPosition,
    },
    queries,
    pages: mergeKeyStats(pageRows, normalizePageKey),
    pageUrls,
    queryLookupKeys: [
      ...new Set([...queries.keys(), ...queryRows.map((row) => row.key)]),
    ],
    pageLookupKeys: [
      ...new Set(pageRows.flatMap((row) => pageLookupVariants(row.key))),
    ],
  };
}

export type BingFirstSeen = {
  queries: Map<string, string>;
  pages: Map<string, string>;
  queryCoverageFirst: string | null;
  pageCoverageFirst: string | null;
};

function minByKey(
  rows: ReadonlyMap<string, string>,
  normalize: (key: string) => string | null,
): Map<string, string> {
  const result = new Map<string, string>();
  for (const [raw, first] of rows) {
    const key = normalize(raw);
    if (!key) continue;
    const existing = result.get(key);
    if (existing === undefined || first < existing) result.set(key, first);
  }
  return result;
}

/** All-time first week per Bing key, and the first week Bing holds at all. */
export async function loadBingFirstSeen(
  siteId: number,
): Promise<BingFirstSeen> {
  const [queries, pages, queryCoverage, pageCoverage] = await Promise.all([
    bingQueryWeeklyRepo.firstPeriodsAll(siteId),
    bingPageWeeklyRepo.firstPeriodsAll(siteId),
    bingQueryWeeklyRepo.coverage(siteId),
    bingPageWeeklyRepo.coverage(siteId),
  ]);
  return {
    queries: minByKey(queries, normalizeQueryKey),
    pages: minByKey(pages, normalizePageKey),
    queryCoverageFirst: queryCoverage.firstPeriod,
    pageCoverageFirst: pageCoverage.firstPeriod,
  };
}

export async function loadBingWeeks(
  siteId: number,
  startDate: string,
  endDate: string,
): Promise<WeekSummary> {
  const periods = await bingQueryWeeklyRepo.listPeriods(
    siteId,
    weekLookbackStart(startDate),
    endDate,
  );
  return summarizeWeeks(periods, startDate, endDate);
}

export type BingWeeklyData = {
  totals: Map<string, { impressions: number; position: number | null }>;
  queryRows: WeeklyKeyRow[];
  pageRows: WeeklyKeyRow[];
};

/** The weekly rows of the whole weeks, keys normalized. */
export async function loadBingWeekly(
  siteId: number,
  anchors: readonly string[],
): Promise<BingWeeklyData> {
  if (anchors.length === 0) {
    return { totals: new Map(), queryRows: [], pageRows: [] };
  }
  const from = anchors[0]!;
  const to = anchors[anchors.length - 1]!;
  const [totals, queryRows, pageRows] = await Promise.all([
    bingQueryWeeklyRepo.periodTotals(siteId, from, to),
    bingQueryWeeklyRepo.weeklyKeyRows(siteId, from, to),
    bingPageWeeklyRepo.weeklyKeyRows(siteId, from, to),
  ]);
  const wanted = new Set(anchors);
  const shape = (
    rows: Array<{
      anchor: string;
      key: string;
      position: number;
      impressions: number;
    }>,
    normalize: (key: string) => string | null,
  ): WeeklyKeyRow[] => {
    const shaped: WeeklyKeyRow[] = [];
    for (const row of rows) {
      if (!wanted.has(row.anchor)) continue;
      const key = normalize(row.key);
      if (!key) continue;
      shaped.push({
        anchor: row.anchor,
        key,
        position: row.position,
        impressions: row.impressions,
      });
    }
    return shaped;
  };
  return {
    totals: new Map(
      totals
        .filter((row) => wanted.has(row.anchor))
        .map((row) => [
          row.anchor,
          { impressions: row.impressions, position: row.impressionPosition },
        ]),
    ),
    queryRows: shape(queryRows, normalizeQueryKey),
    pageRows: shape(pageRows, normalizePageKey),
  };
}
