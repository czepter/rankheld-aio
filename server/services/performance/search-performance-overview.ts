import type { Actor } from "#server/services/context";
import * as bingSiteRepo from "#server/repositories/bing-site.repo";
import * as bingTrafficDailyRepo from "#server/repositories/bing-traffic-daily.repo";
import * as gscDailyPageRepo from "#server/repositories/gsc-daily-page.repo";
import * as gscDailyQueryRepo from "#server/repositories/gsc-daily-query.repo";
import * as keywordQueryRepo from "#server/repositories/keyword-query.repo";
import * as pageRepo from "#server/repositories/page.repo";
import {
  ctrFraction,
  rankChange,
  round,
  wirePosition,
  type WeekSummary,
} from "#server/services/bing/aggregate";
import { gateOfBingSite } from "#server/services/bing/status";
import {
  getProjectOverview,
  type ProjectOverviewContext,
} from "#server/services/performance/overview";
import {
  buildWeeklyPoints,
  combineListMetrics,
  combineNewCount,
  combinePositions,
  emptyTrendPoint,
  mergeDailyTraffic,
  mergeKeyStats,
  unionReach,
  weeklyBucketCounts,
  type KeyStat,
  type ListMetrics,
  type ReachCounts,
  type WeeklyKeyRow,
} from "#server/services/performance/search-performance-combine";
import {
  loadBingFirstSeen,
  loadBingWeekly,
  loadBingWeeks,
  loadBingWindow,
  normalizePageKey,
  normalizeQueryKey,
  type BingFirstSeen,
  type BingWindow,
} from "#server/services/performance/search-performance-bing";
import { requireProjectAccess } from "#server/services/projects/access";
import { mapWithConcurrency } from "#server/utils/concurrency";
import {
  calculateProjectPerformanceKpiDeltas,
  type ProjectPerformanceKpiTotals,
} from "#server/utils/project-performance-kpi-deltas";
import {
  getProjectPerformanceComparisonDateRange,
  type ProjectPerformanceRequestFilters,
} from "#server/utils/project-performance-filters";
import { pageIdentityKey } from "#server/utils/project-pages";
import {
  WEEKLY_METRIC_FIELDS,
  type SearchPerformanceBingState,
  type SearchPerformanceOverviewData,
  type SearchPerformanceTopPage,
  type SearchPerformanceTopQuery,
  type SearchPerformanceTrendPoint,
} from "~~/shared/types/search-performance";
import type { SearchPerformanceSource } from "~~/shared/utils/search-performance-sources";
import type { BingWeeks } from "~~/shared/types/bing";
import { normalizeProjectKeywordQuery } from "~~/shared/utils/keyword-query-normalize";
import { UNASSIGNED_KEYWORD_NORMALIZED_QUERY } from "~~/shared/utils/project-unassigned-keyword";

const LOOKUP_CONCURRENCY = 2;
const TOP_LIST_SIZE = 10;
const NO_WEEKS: BingWeeks = { from: null, to: null, droppedPartial: 0 };
const NO_BING_WINDOW = { from: "9999-12-31", to: "0000-01-01" };

type FilterSubset = Pick<
  ProjectPerformanceRequestFilters,
  "country" | "startDate" | "endDate" | "compare"
>;

type GoogleOverview = Omit<
  SearchPerformanceOverviewData,
  "topQueries" | "topPages" | "trend"
> & {
  topQueries: SearchPerformanceTopQuery[];
  topPages: SearchPerformanceTopPage[];
  trend: SearchPerformanceTrendPoint[];
};

function toWeeks(summary: WeekSummary): BingWeeks {
  return {
    from: summary.from,
    to: summary.to,
    droppedPartial: summary.droppedPartial,
  };
}

function emptyOverview(
  projectCuid: string,
  filters: FilterSubset,
): SearchPerformanceOverviewData {
  return {
    projectCuid,
    startDate: filters.startDate,
    endDate: filters.endDate,
    compare: filters.compare,
    totalClicks: 0,
    queryClicks: 0,
    anonymizedQueryClicks: 0,
    unattributedPageClicks: 0,
    totalImpressions: 0,
    avgCtr: 0,
    avgPosition: 0,
    clicksDeltaPercent: null,
    impressionsDeltaPercent: null,
    ctrDeltaPoints: null,
    positionDelta: null,
    keywordsTotal: 0,
    keywordsDelta: 0,
    pagesTotal: 0,
    pagesDelta: 0,
    keywordsTop1Total: 0,
    keywordsTop1Delta: 0,
    keywordsTop3Total: 0,
    keywordsTop3Delta: 0,
    keywordsTop10Total: 0,
    keywordsTop10Delta: 0,
    pagesTop10Total: 0,
    pagesTop10Delta: 0,
    newKeywordsTotal: 0,
    newKeywordsDelta: 0,
    newPagesTotal: 0,
    newPagesDelta: 0,
    topQueries: [],
    topPages: [],
    trend: [],
  };
}

function sumTraffic(
  rows: ReadonlyArray<{ clicks: number; impressions: number }>,
) {
  let clicks = 0;
  let impressions = 0;
  for (const row of rows) {
    clicks += row.clicks;
    impressions += row.impressions;
  }
  return { clicks, impressions };
}

type SourceKpis = {
  clicks: number;
  impressions: number;
  /** Impression weight of the position (the rows the position is over). */
  position: number | null;
  positionWeight: number;
};

function combineKpis(parts: readonly SourceKpis[]): {
  totalClicks: number;
  totalImpressions: number;
  avgCtr: number;
  avgPosition: number;
} {
  const clicks = parts.reduce((sum, part) => sum + part.clicks, 0);
  const impressions = parts.reduce((sum, part) => sum + part.impressions, 0);
  const position = combinePositions(
    parts.map((part) => ({
      value: part.position,
      weight: part.positionWeight,
    })),
  );
  return {
    totalClicks: clicks,
    totalImpressions: impressions,
    avgCtr: impressions > 0 ? clicks / impressions : 0,
    avgPosition: position ?? 0,
  };
}

function totalsToSourceKpis(
  totals: ProjectPerformanceKpiTotals | null,
): SourceKpis {
  if (!totals) {
    return { clicks: 0, impressions: 0, position: null, positionWeight: 0 };
  }
  return {
    clicks: totals.totalClicks,
    impressions: totals.totalImpressions,
    position: totals.avgPosition > 0 ? totals.avgPosition : null,
    positionWeight: totals.totalImpressions,
  };
}

/** The Google side alone; without Google there is nothing to compare. */
function googleOnlyKpis(kpis: SourceKpis | null) {
  return combineKpis(kpis ? [kpis] : []);
}

function bingKpis(window: BingWindow): SourceKpis {
  const traffic = sumTraffic(window.traffic);
  /* The position covers whole weeks, so it weighs with Bing's traffic over the
     same weeks, not with the bounded list of query rows. */
  const wholeWeeks = window.bounds
    ? sumTraffic(
        window.traffic.filter(
          (row) =>
            row.date >= window.bounds!.from &&
            row.date <= addDays(window.bounds!.to, 6),
        ),
      )
    : { clicks: 0, impressions: 0 };
  return {
    clicks: traffic.clicks,
    impressions: traffic.impressions,
    position: window.weekly?.position ?? null,
    positionWeight:
      wholeWeeks.impressions > 0
        ? wholeWeeks.impressions
        : (window.weekly?.impressions ?? 0),
  };
}

function emptyBingWindow(): BingWindow {
  return {
    bounds: null,
    traffic: [],
    weekly: null,
    queries: new Map(),
    pages: new Map(),
    pageUrls: new Map(),
    queryLookupKeys: [],
    pageLookupKeys: [],
  };
}

function googleReach(
  google: GoogleOverview,
  kind: "keywords" | "pages",
): { current: ReachCounts; previous: ReachCounts } {
  if (kind === "keywords") {
    return {
      current: {
        top1: google.keywordsTop1Total,
        top3: google.keywordsTop3Total,
        top10: google.keywordsTop10Total,
        total: google.keywordsTotal,
      },
      previous: {
        top1: google.keywordsTop1Total - google.keywordsTop1Delta,
        top3: google.keywordsTop3Total - google.keywordsTop3Delta,
        top10: google.keywordsTop10Total - google.keywordsTop10Delta,
        total: google.keywordsTotal - google.keywordsDelta,
      },
    };
  }
  return {
    current: {
      top1: 0,
      top3: 0,
      top10: google.pagesTop10Total,
      total: google.pagesTotal,
    },
    previous: {
      top1: 0,
      top3: 0,
      top10: google.pagesTop10Total - google.pagesTop10Delta,
      total: google.pagesTotal - google.pagesDelta,
    },
  };
}

const ZERO_REACH: ReachCounts = { top1: 0, top3: 0, top10: 0, total: 0 };

function addDays(date: string, days: number): string {
  return new Date(Date.parse(`${date}T00:00:00.000Z`) + days * 86_400_000)
    .toISOString()
    .slice(0, 10);
}

type Windows = {
  current: { start: string; end: string };
  previous: { start: string; end: string };
};

type Overlap = {
  queries: Map<string, KeyStat>;
  pages: Map<string, KeyStat>;
};

/**
 * Google stats of the Bing keys, for each window. The four lookups scan the
 * Google hypertables, so two run at a time.
 */
async function loadGoogleOverlaps(
  propertyIds: number[],
  entries: ReadonlyArray<{
    window: { start: string; end: string };
    bing: BingWindow;
  }>,
): Promise<Overlap[]> {
  if (propertyIds.length === 0) {
    return entries.map(() => ({ queries: new Map(), pages: new Map() }));
  }
  const overlaps: Overlap[] = entries.map(() => ({
    queries: new Map(),
    pages: new Map(),
  }));
  const tasks = entries.flatMap(({ window, bing }, index) => [
    async () => {
      const rows = await gscDailyQueryRepo.keyStatsForQueries(
        propertyIds,
        window.start,
        window.end,
        bing.queryLookupKeys,
      );
      overlaps[index]!.queries = mergeKeyStats(rows, normalizeQueryKey);
    },
    async () => {
      const rows = await gscDailyPageRepo.keyStatsForPageUrls(
        propertyIds,
        window.start,
        window.end,
        bing.pageLookupKeys,
      );
      overlaps[index]!.pages = mergeKeyStats(rows, normalizePageKey);
    },
  ]);
  await mapWithConcurrency(tasks, LOOKUP_CONCURRENCY, (task) => task());
  return overlaps;
}

function emptyOverlap(): Overlap {
  return { queries: new Map(), pages: new Map() };
}

type Counts = {
  keywords: ReachCounts;
  pages: ReachCounts;
  newKeywords: number;
  newPages: number;
};

function countWindow(args: {
  googleKeywords: ReachCounts;
  googlePages: ReachCounts;
  googleNewKeywords: number;
  googleNewPages: number;
  window: { start: string; end: string };
  bing: BingWindow;
  overlap: Overlap;
  first: BingFirstSeen;
  googleKeywordFirst: ReadonlyMap<string, string>;
  googlePageFirst: ReadonlyMap<string, string>;
}): Counts {
  const bingWindow = args.bing.bounds ?? NO_BING_WINDOW;
  const hasEarlier = (coverageFirst: string | null) =>
    coverageFirst !== null && coverageFirst < args.window.start;
  return {
    keywords: unionReach(
      args.googleKeywords,
      args.overlap.queries,
      args.bing.queries,
    ),
    pages: unionReach(args.googlePages, args.overlap.pages, args.bing.pages),
    newKeywords: combineNewCount({
      googleNew: args.googleNewKeywords,
      window: args.window,
      bingWindow,
      bingFirst: args.first.queries,
      googleFirst: args.googleKeywordFirst,
      bingHasEarlier: hasEarlier(args.first.queryCoverageFirst),
    }),
    newPages: combineNewCount({
      googleNew: args.googleNewPages,
      window: args.window,
      bingWindow,
      bingFirst: args.first.pages,
      googleFirst: args.googlePageFirst,
      bingHasEarlier: hasEarlier(args.first.pageCoverageFirst),
    }),
  };
}

function rankingSummary(current: Counts, previous: Counts) {
  const delta = (a: number, b: number) => a - b;
  return {
    keywordsTotal: current.keywords.total,
    keywordsDelta: delta(current.keywords.total, previous.keywords.total),
    pagesTotal: current.pages.total,
    pagesDelta: delta(current.pages.total, previous.pages.total),
    keywordsTop1Total: current.keywords.top1,
    keywordsTop1Delta: delta(current.keywords.top1, previous.keywords.top1),
    keywordsTop3Total: current.keywords.top3,
    keywordsTop3Delta: delta(current.keywords.top3, previous.keywords.top3),
    keywordsTop10Total: current.keywords.top10,
    keywordsTop10Delta: delta(current.keywords.top10, previous.keywords.top10),
    pagesTop10Total: current.pages.top10,
    pagesTop10Delta: delta(current.pages.top10, previous.pages.top10),
    newKeywordsTotal: current.newKeywords,
    newKeywordsDelta: delta(current.newKeywords, previous.newKeywords),
    newPagesTotal: current.newPages,
    newPagesDelta: delta(current.newPages, previous.newPages),
  };
}

function pageFirstSeenByKey(
  pageRows: ReadonlyArray<{ url: string; firstSeenDate: string | null }>,
): Map<string, string> {
  const result = new Map<string, string>();
  for (const page of pageRows) {
    if (!page.firstSeenDate) continue;
    const key = pageIdentityKey(page.url);
    if (!key) continue;
    const first = String(page.firstSeenDate);
    const existing = result.get(key);
    if (existing === undefined || first < existing) result.set(key, first);
  }
  return result;
}

function topKeys(stats: ReadonlyMap<string, KeyStat>, size: number): string[] {
  return [...stats.values()]
    .sort(
      (a, b) =>
        b.clicks - a.clicks ||
        b.impressions - a.impressions ||
        a.key.localeCompare(b.key),
    )
    .slice(0, size)
    .map((stat) => stat.key);
}

function metricsOfStat(
  stat: KeyStat | undefined,
  previous: KeyStat | undefined,
): ListMetrics | null {
  if (!stat) return null;
  return {
    clicks: stat.clicks,
    impressions: stat.impressions,
    position: stat.impressionPosition,
    change: rankChange(
      stat.impressionPosition,
      previous?.impressionPosition ?? null,
    ),
  };
}

function toRoundedChange(value: number | null): number | null {
  return value === null ? null : round(value, 1);
}

type QueryListInput = {
  google: GoogleOverview | null;
  googleLookup: ReadonlyMap<string, KeyStat>;
  bing: BingWindow;
  bingBefore: BingWindow;
  keywordQueryByNormalized: ReadonlyMap<
    string,
    { cuid: string; firstSeenDate: string | null; lastSeenDate: string | null }
  >;
};

function buildTopQueries(input: QueryListInput): SearchPerformanceTopQuery[] {
  const rows: SearchPerformanceTopQuery[] = [];
  const handled = new Set<string>();
  const googleByKey = new Map<string, SearchPerformanceTopQuery>();
  for (const row of input.google?.topQueries ?? []) {
    if (row.isSynthetic) {
      rows.push(row);
      continue;
    }
    const key = normalizeProjectKeywordQuery(row.query);
    googleByKey.set(key, row);
  }
  const keys = new Set<string>([
    ...googleByKey.keys(),
    ...topKeys(input.bing.queries, TOP_LIST_SIZE),
  ]);
  for (const key of keys) {
    if (handled.has(key)) continue;
    handled.add(key);
    const googleRow = googleByKey.get(key);
    const googleStat = input.googleLookup.get(key);
    const google: ListMetrics | null = googleRow
      ? {
          clicks: googleRow.clicks,
          impressions: googleRow.impressions,
          position: googleRow.position,
          change: googleRow.change,
        }
      : googleStat
        ? {
            clicks: googleStat.clicks,
            impressions: googleStat.impressions,
            position: googleStat.impressionPosition,
            change: null,
          }
        : null;
    const bing = metricsOfStat(
      input.bing.queries.get(key),
      input.bingBefore.queries.get(key),
    );
    const combined = combineListMetrics(google, bing);
    if (combined.clicks === 0 && combined.impressions === 0) continue;
    const known = input.keywordQueryByNormalized.get(key);
    const position = wirePosition(combined.position);
    const change = toRoundedChange(combined.change);
    rows.push({
      /* Empty without a keyword row: the page then draws no link. */
      id: known?.cuid ?? googleRow?.id ?? "",
      query: googleRow?.query ?? key,
      firstSeenDate: known?.firstSeenDate ?? null,
      lastSeenDate: known?.lastSeenDate ?? null,
      clicks: combined.clicks,
      impressions: combined.impressions,
      ctr: ctrFraction(combined.clicks, combined.impressions),
      position,
      change,
      recentPosition: position === null ? null : round(position, 1),
      previousPosition:
        position === null || change === null
          ? null
          : round(position + change, 1),
    });
  }
  return rows.sort((a, b) => b.clicks - a.clicks).slice(0, TOP_LIST_SIZE);
}

type PageIdentity = {
  cuid: string;
  url: string;
  title: string | null;
  statusCode: number | null;
};

type PageListInput = {
  google: GoogleOverview | null;
  googleLookup: ReadonlyMap<string, KeyStat>;
  bing: BingWindow;
  bingBefore: BingWindow;
  identityByKey: ReadonlyMap<string, PageIdentity>;
};

function buildTopPages(input: PageListInput): SearchPerformanceTopPage[] {
  const rows: SearchPerformanceTopPage[] = [];
  const googleByKey = new Map<string, SearchPerformanceTopPage>();
  for (const row of input.google?.topPages ?? []) {
    const key = normalizePageKey(row.url);
    if (key) googleByKey.set(key, row);
  }
  const keys = new Set<string>([
    ...googleByKey.keys(),
    ...topKeys(input.bing.pages, TOP_LIST_SIZE),
  ]);
  for (const key of keys) {
    const googleRow = googleByKey.get(key);
    const googleStat = input.googleLookup.get(key);
    const google: ListMetrics | null = googleRow
      ? {
          clicks: googleRow.clicks,
          impressions: googleRow.impressions,
          position: googleRow.position,
          change: googleRow.change,
        }
      : googleStat
        ? {
            clicks: googleStat.clicks,
            impressions: googleStat.impressions,
            position: googleStat.impressionPosition,
            change: null,
          }
        : null;
    const bing = metricsOfStat(
      input.bing.pages.get(key),
      input.bingBefore.pages.get(key),
    );
    const combined = combineListMetrics(google, bing);
    if (combined.clicks === 0 && combined.impressions === 0) continue;
    const identity = input.identityByKey.get(key);
    const rawUrl = input.bing.pageUrls.get(key);
    rows.push({
      ...(googleRow ?? {}),
      id: googleRow?.id ?? identity?.cuid ?? "",
      url: googleRow?.url ?? identity?.url ?? rawUrl ?? key,
      title: googleRow?.title ?? identity?.title ?? null,
      clicks: combined.clicks,
      impressions: combined.impressions,
      ctr: ctrFraction(combined.clicks, combined.impressions),
      position: wirePosition(combined.position),
      change: toRoundedChange(combined.change) ?? 0,
    });
  }
  return rows.sort((a, b) => b.clicks - a.clicks).slice(0, TOP_LIST_SIZE);
}

function bingDailyPoints(window: BingWindow): SearchPerformanceTrendPoint[] {
  return window.traffic.map((row) =>
    emptyTrendPoint(row.date, row.clicks, row.impressions),
  );
}

/** A week's position weighs with Bing's traffic that week, not its query rows. */
function weightByTraffic(
  totals: ReadonlyMap<string, { impressions: number; position: number | null }>,
  anchors: readonly string[],
  window: BingWindow,
): Map<string, { impressions: number; position: number | null }> {
  const result = new Map<
    string,
    { impressions: number; position: number | null }
  >();
  for (const anchor of anchors) {
    const week = totals.get(anchor);
    if (!week) continue;
    const last = addDays(anchor, 6);
    const traffic = sumTraffic(
      window.traffic.filter((row) => row.date >= anchor && row.date <= last),
    );
    result.set(anchor, {
      ...week,
      impressions:
        traffic.impressions > 0 ? traffic.impressions : week.impressions,
    });
  }
  return result;
}

function sumNewByWeek(
  anchors: readonly string[],
  daily: ReadonlyArray<{ date: string; value: number }>,
): Map<string, number> {
  const result = new Map<string, number>();
  for (const anchor of anchors) {
    const last = addDays(anchor, 6);
    result.set(
      anchor,
      daily
        .filter((row) => row.date >= anchor && row.date <= last)
        .reduce((sum, row) => sum + row.value, 0),
    );
  }
  return result;
}

async function buildWeeklyTrend(args: {
  siteId: number;
  propertyIds: number[];
  weeks: WeekSummary;
  bing: BingWindow;
  google: GoogleOverview | null;
  first: BingFirstSeen;
  googleKeywordFirst: ReadonlyMap<string, string>;
  googlePageFirst: ReadonlyMap<string, string>;
}): Promise<SearchPerformanceTrendPoint[]> {
  const anchors = args.weeks.anchors;
  if (anchors.length === 0) return [];
  const weekly = await loadBingWeekly(args.siteId, anchors);

  let googleQueryRows: WeeklyKeyRow[] = [];
  let googlePageRows: WeeklyKeyRow[] = [];
  if (args.google && args.propertyIds.length > 0) {
    const [queries, pages] = await mapWithConcurrency(
      [
        () =>
          gscDailyQueryRepo.weeklyBestPositions(
            args.propertyIds,
            anchors,
            args.bing.queryLookupKeys,
          ),
        () =>
          gscDailyPageRepo.weeklyBestPagePositions(
            args.propertyIds,
            anchors,
            args.bing.pageLookupKeys,
          ),
      ],
      LOOKUP_CONCURRENCY,
      (task) => task(),
    );
    const shape = (
      rows: Array<{
        anchor: string;
        key: string;
        bestPosition: number;
        impressions: number;
      }>,
      normalize: (key: string) => string | null,
    ): WeeklyKeyRow[] =>
      rows.flatMap((row) => {
        const key = normalize(row.key);
        return key
          ? [
              {
                anchor: row.anchor,
                key,
                position: Number(row.bestPosition),
                impressions: Number(row.impressions),
              },
            ]
          : [];
      });
    googleQueryRows = shape(queries as never, normalizeQueryKey);
    googlePageRows = shape(pages as never, normalizePageKey);
  }

  const googleDaily = (args.google?.trend ?? []).map((point) => ({
    date: point.date,
    clicks: point.clicks,
    impressions: point.impressions,
    position: point.position,
    newKeywords: point.newKeywords,
    newPages: point.newPages,
  }));
  const googleNewKeywords = sumNewByWeek(
    anchors,
    googleDaily.map((row) => ({ date: row.date, value: row.newKeywords })),
  );
  const googleNewPages = sumNewByWeek(
    anchors,
    googleDaily.map((row) => ({ date: row.date, value: row.newPages })),
  );
  const weeklyNew = (
    googleNew: ReadonlyMap<string, number>,
    bingFirst: ReadonlyMap<string, string>,
    googleFirst: ReadonlyMap<string, string>,
    coverageFirst: string | null,
  ) =>
    new Map(
      anchors.map((anchor) => [
        anchor,
        combineNewCount({
          googleNew: googleNew.get(anchor) ?? 0,
          window: { start: anchor, end: addDays(anchor, 6) },
          bingWindow: { from: anchor, to: anchor },
          bingFirst,
          googleFirst,
          bingHasEarlier: coverageFirst !== null && coverageFirst < anchor,
        }),
      ]),
    );

  return buildWeeklyPoints({
    anchors,
    googleDaily,
    bingDaily: args.bing.traffic,
    bingWeekTotals: weightByTraffic(weekly.totals, anchors, args.bing),
    keywordBuckets: weeklyBucketCounts(googleQueryRows, weekly.queryRows),
    pageBuckets: weeklyBucketCounts(googlePageRows, weekly.pageRows),
    newKeywords: weeklyNew(
      googleNewKeywords,
      args.first.queries,
      args.googleKeywordFirst,
      args.first.queryCoverageFirst,
    ),
    newPages: weeklyNew(
      googleNewPages,
      args.first.pages,
      args.googlePageFirst,
      args.first.pageCoverageFirst,
    ),
  });
}

/** What the overview's four changes are computed from. */
export type SearchPerformanceComparison = {
  sources: ("google" | "bing")[];
  current: ProjectPerformanceKpiTotals;
  previous: ProjectPerformanceKpiTotals;
  /** Query figures compare like with like: Bing reaches back far enough, or
      is not part of the source. */
  queriesCovered: boolean;
};

/**
 * The Search Performance overview for one source.
 *
 * - `google`: the existing Google overview, untouched.
 * - `bing`: the same screen from Bing data. Daily traffic fills clicks and
 *   impressions; the weekly query and page rows fill position and the
 *   keyword, page and new counts, over whole weeks only.
 * - `all`: both combined (summed traffic, impression-weighted positions,
 *   counts over the union of keys and pages).
 *
 * Bing has no country split. With a country set, `bing` answers the
 * not-applicable state and `all` falls back to the Google figures.
 */
export async function getSearchPerformanceOverview(
  userId: Actor,
  projectCuid: string,
  filters: ProjectPerformanceRequestFilters,
  source: SearchPerformanceSource,
  now: Date = new Date(),
  onComparison?: (comparison: SearchPerformanceComparison) => void,
): Promise<SearchPerformanceOverviewData> {
  const googleTotals = (
    current: ProjectPerformanceKpiTotals,
    previous: ProjectPerformanceKpiTotals,
  ) =>
    onComparison?.({
      sources: ["google"],
      current,
      previous,
      queriesCovered: true,
    });
  if (source === "google") {
    return (await getProjectOverview(
      userId,
      projectCuid,
      filters,
      now,
      googleTotals,
    )) as unknown as SearchPerformanceOverviewData;
  }

  const project = await requireProjectAccess(
    userId,
    projectCuid,
    "project.read",
  );
  const bingRow = await bingSiteRepo.findByProjectIdWithConnection(project.id);
  const excluded = filters.country !== "all" ? "country_filter" : null;

  if (!bingRow || excluded) {
    const state: SearchPerformanceBingState = {
      connected: Boolean(bingRow),
      reauthRequired: bingRow ? gateOfBingSite(bingRow) === "reauth" : false,
      bingExcludedReason: excluded,
      weeks: NO_WEEKS,
    };
    if (source === "all") {
      const google = (await getProjectOverview(
        userId,
        projectCuid,
        filters,
        now,
        googleTotals,
      )) as unknown as SearchPerformanceOverviewData;
      return { ...google, source: "google", bing: state };
    }
    return {
      ...emptyOverview(projectCuid, filters),
      source: "bing",
      bing: state,
      trendBySource: { google: [], bing: [] },
      trendWeekly: [],
      weeklyMetricFields: WEEKLY_METRIC_FIELDS,
    };
  }

  const siteId = bingRow.site.id;
  const comparison = getProjectPerformanceComparisonDateRange(filters);
  const windows: Windows = {
    current: { start: filters.startDate, end: filters.endDate },
    previous: { start: comparison.startDate, end: comparison.endDate },
  };
  const withGoogle = source === "all";

  const googleCapture: {
    previousTotals: ProjectPerformanceKpiTotals | null;
    context: ProjectOverviewContext | null;
  } = { previousTotals: null, context: null };

  // Overlap independent Bing reads (bing_traffic_daily, bing_query_weekly,
  // bing_page_weekly) with getProjectOverview; Bing tables do not share the
  // GSC hypertable concurrency budget.
  const [google, bingNow, bingBefore, weeks, first, trafficCoverage] =
    await Promise.all([
      withGoogle
        ? (getProjectOverview(
            userId,
            projectCuid,
            filters,
            now,
            (_current, previous) => {
              googleCapture.previousTotals = previous;
            },
            (context) => {
              googleCapture.context = context;
            },
          ) as unknown as Promise<GoogleOverview>)
        : Promise.resolve(null),
      loadBingWindow(siteId, windows.current.start, windows.current.end),
      loadBingWindow(siteId, windows.previous.start, windows.previous.end),
      loadBingWeeks(siteId, windows.current.start, windows.current.end),
      loadBingFirstSeen(siteId),
      bingTrafficDailyRepo.coverage(siteId),
    ]);

  const propertyIds = withGoogle
    ? (googleCapture.context?.propertyIds ?? [])
    : [];

  /* Changes compare like with like. Where Bing holds nothing for the compare
     period, it would count as pure growth, so the changes ignore Bing. */
  const trafficCovered =
    trafficCoverage.firstDate !== null &&
    trafficCoverage.firstDate <= windows.previous.start;
  const weeklyCovered = (coverageFirst: string | null) =>
    coverageFirst !== null &&
    (bingBefore.bounds
      ? coverageFirst <= bingBefore.bounds.from
      : coverageFirst <= windows.previous.start);
  const keywordsCovered = weeklyCovered(first.queryCoverageFirst);
  const pagesCovered = weeklyCovered(first.pageCoverageFirst);

  // Google side of the combined figures. Skipped for a Bing-only answer.
  let googleKpiNow: SourceKpis | null = null;
  let googleKpiBefore: SourceKpis | null = null;
  let overlapNow: Overlap = { queries: new Map(), pages: new Map() };
  let overlapBefore: Overlap = { queries: new Map(), pages: new Map() };
  let googleKeywordFirst = new Map<string, string>();
  let googlePageFirst = new Map<string, string>();
  let googleQueryLookup = new Map<string, KeyStat>();
  let googlePageLookup = new Map<string, KeyStat>();

  // Combine Bing top-query metadata and Bing first-seen lookup into a single
  // scoped keyword_queries query, skipping keys already loaded by
  // getProjectOverview.
  const keysAlreadyQueried = new Set(
    googleCapture.context?.lookedUpNormalizedQueries ?? [],
  );
  const extraKeywordNormalizedKeys = Array.from(
    new Set([
      ...(google?.topQueries ?? [])
        .filter((row) => !row.isSynthetic)
        .map((row) => normalizeProjectKeywordQuery(row.query)),
      ...topKeys(bingNow.queries, TOP_LIST_SIZE),
      ...(google ? first.queries.keys() : []),
    ]),
  ).filter((key) => !keysAlreadyQueried.has(key));

  const [pageIdentityRows, extraKeywordRows, overlaps] = await Promise.all([
    googleCapture.context?.pageIdentityRows
      ? Promise.resolve(googleCapture.context.pageIdentityRows)
      : pageRepo.listByProjectId(project.id),
    extraKeywordNormalizedKeys.length > 0
      ? keywordQueryRepo.listByNormalizedQueries(
          project.id,
          extraKeywordNormalizedKeys,
        )
      : Promise.resolve([]),
    google
      ? loadGoogleOverlaps(propertyIds, [
          { window: windows.current, bing: bingNow },
          { window: windows.previous, bing: bingBefore },
        ])
      : Promise.resolve<[Overlap, Overlap]>([emptyOverlap(), emptyOverlap()]),
  ]);

  const allKeywordRows = [
    ...(googleCapture.context?.keywordQueryRows ?? []),
    ...extraKeywordRows,
  ];
  const allKeywordByNormalized = new Map(
    allKeywordRows.map((row) => [row.normalizedQuery, row]),
  );

  const identityByKey = new Map<string, PageIdentity>(
    pageIdentityRows.flatMap((page) => {
      const key = pageIdentityKey(page.url);
      return key
        ? [
            [
              key,
              {
                cuid: page.cuid,
                url: page.url,
                title: page.title,
                statusCode: page.statusCode,
              },
            ] as const,
          ]
        : [];
    }),
  );
  const keywordQueryByNormalized = new Map(
    allKeywordRows.map((row) => [
      row.normalizedQuery,
      {
        cuid: row.cuid,
        firstSeenDate: row.firstSeenDate ? String(row.firstSeenDate) : null,
        lastSeenDate: row.lastSeenDate ? String(row.lastSeenDate) : null,
      },
    ]),
  );

  if (google) {
    /* Current and previous Google figures are already computed inside
       getProjectOverview (filters.country is guaranteed "all" here). */
    const kpiNow: SourceKpis = {
      clicks: google.totalClicks,
      impressions: google.totalImpressions,
      position: google.avgPosition > 0 ? google.avgPosition : null,
      positionWeight: google.totalImpressions,
    };
    const kpiBefore = totalsToSourceKpis(googleCapture.previousTotals);
    const [overlapA = emptyOverlap(), overlapB = emptyOverlap()] = overlaps;
    const keywordFirst = new Map<string, string>();
    for (const key of first.queries.keys()) {
      if (key === UNASSIGNED_KEYWORD_NORMALIZED_QUERY) continue;
      const row = allKeywordByNormalized.get(key);
      if (row?.firstSeenDate) {
        keywordFirst.set(key, String(row.firstSeenDate));
      }
    }
    googleKpiNow = kpiNow;
    googleKpiBefore = kpiBefore;
    overlapNow = overlapA;
    overlapBefore = overlapB;
    googleKeywordFirst = keywordFirst;
    googlePageFirst = pageFirstSeenByKey(
      pageIdentityRows.map((page) => ({
        url: page.url,
        firstSeenDate: page.firstSeenDate ? String(page.firstSeenDate) : null,
      })),
    );
    googleQueryLookup = overlapNow.queries;
    googlePageLookup = overlapNow.pages;
  }

  const kpiNow = combineKpis(
    [googleKpiNow, bingKpis(bingNow)].filter(
      (part): part is SourceKpis => !!part,
    ),
  );
  const kpiBefore = combineKpis(
    [googleKpiBefore, bingKpis(bingBefore)].filter(
      (part): part is SourceKpis => !!part,
    ),
  );
  const comparedNow = trafficCovered ? kpiNow : googleOnlyKpis(googleKpiNow);
  const comparedBefore = trafficCovered
    ? kpiBefore
    : googleOnlyKpis(googleKpiBefore);
  const kpiDeltas = calculateProjectPerformanceKpiDeltas(
    comparedNow,
    comparedBefore,
  );
  onComparison?.({
    sources: !trafficCovered
      ? ["google"]
      : withGoogle
        ? ["google", "bing"]
        : ["bing"],
    current: comparedNow,
    previous: comparedBefore,
    queriesCovered: keywordsCovered,
  });

  const googleKeywordReach = google
    ? googleReach(google, "keywords")
    : { current: ZERO_REACH, previous: ZERO_REACH };
  const googlePageReach = google
    ? googleReach(google, "pages")
    : { current: ZERO_REACH, previous: ZERO_REACH };
  const googleNewKeywords = google
    ? {
        current: google.newKeywordsTotal,
        previous: google.newKeywordsTotal - google.newKeywordsDelta,
      }
    : { current: 0, previous: 0 };
  const googleNewPages = google
    ? {
        current: google.newPagesTotal,
        previous: google.newPagesTotal - google.newPagesDelta,
      }
    : { current: 0, previous: 0 };

  const countsNow = countWindow({
    googleKeywords: googleKeywordReach.current,
    googlePages: googlePageReach.current,
    googleNewKeywords: googleNewKeywords.current,
    googleNewPages: googleNewPages.current,
    window: windows.current,
    bing: bingNow,
    overlap: overlapNow,
    first,
    googleKeywordFirst,
    googlePageFirst,
  });
  const countsBefore = countWindow({
    googleKeywords: googleKeywordReach.previous,
    googlePages: googlePageReach.previous,
    googleNewKeywords: googleNewKeywords.previous,
    googleNewPages: googleNewPages.previous,
    window: windows.previous,
    bing: bingBefore,
    overlap: overlapBefore,
    first,
    googleKeywordFirst,
    googlePageFirst,
  });
  /* The same counts without Bing, to compare against where Bing has no data
     for the compare period. */
  const countsNowGoogle = countWindow({
    googleKeywords: googleKeywordReach.current,
    googlePages: googlePageReach.current,
    googleNewKeywords: googleNewKeywords.current,
    googleNewPages: googleNewPages.current,
    window: windows.current,
    bing: emptyBingWindow(),
    overlap: { queries: new Map(), pages: new Map() },
    first,
    googleKeywordFirst,
    googlePageFirst,
  });
  const countsBeforeGoogle = countWindow({
    googleKeywords: googleKeywordReach.previous,
    googlePages: googlePageReach.previous,
    googleNewKeywords: googleNewKeywords.previous,
    googleNewPages: googleNewPages.previous,
    window: windows.previous,
    bing: emptyBingWindow(),
    overlap: { queries: new Map(), pages: new Map() },
    first,
    googleKeywordFirst,
    googlePageFirst,
  });
  const basis = (covered: boolean): [Counts, Counts] =>
    covered ? [countsNow, countsBefore] : [countsNowGoogle, countsBeforeGoogle];
  const totals = rankingSummary(countsNow, countsNow);
  const keywordDeltas = rankingSummary(...basis(keywordsCovered));
  const pageDeltas = rankingSummary(...basis(pagesCovered));
  const ranking = {
    ...totals,
    keywordsDelta: keywordDeltas.keywordsDelta,
    keywordsTop1Delta: keywordDeltas.keywordsTop1Delta,
    keywordsTop3Delta: keywordDeltas.keywordsTop3Delta,
    keywordsTop10Delta: keywordDeltas.keywordsTop10Delta,
    newKeywordsDelta: keywordDeltas.newKeywordsDelta,
    pagesDelta: pageDeltas.pagesDelta,
    pagesTop10Delta: pageDeltas.pagesTop10Delta,
    newPagesDelta: pageDeltas.newPagesDelta,
  };

  const bingDaily = bingDailyPoints(bingNow);
  const trend = google ? mergeDailyTraffic(google.trend, bingDaily) : bingDaily;
  const trendWeekly = await buildWeeklyTrend({
    siteId,
    propertyIds,
    weeks,
    bing: bingNow,
    google,
    first,
    googleKeywordFirst,
    googlePageFirst,
  });

  const bingQueryClicks = [...bingNow.queries.values()].reduce(
    (sum, stat) => sum + stat.clicks,
    0,
  );

  const state: SearchPerformanceBingState = {
    connected: true,
    reauthRequired: gateOfBingSite(bingRow) === "reauth",
    bingExcludedReason: null,
    weeks: toWeeks(weeks),
  };

  return {
    projectCuid,
    startDate: filters.startDate,
    endDate: filters.endDate,
    compare: filters.compare,
    totalClicks: kpiNow.totalClicks,
    queryClicks: (google?.queryClicks ?? 0) + bingQueryClicks,
    anonymizedQueryClicks: google?.anonymizedQueryClicks ?? 0,
    unattributedPageClicks: google?.unattributedPageClicks ?? 0,
    totalImpressions: kpiNow.totalImpressions,
    avgCtr: round(kpiNow.avgCtr, 4),
    avgPosition: round(kpiNow.avgPosition, 2),
    ...kpiDeltas,
    ...ranking,
    trend,
    topQueries: buildTopQueries({
      google,
      googleLookup: googleQueryLookup,
      bing: bingNow,
      bingBefore,
      keywordQueryByNormalized,
    }),
    topPages: buildTopPages({
      google,
      googleLookup: googlePageLookup,
      bing: bingNow,
      bingBefore,
      identityByKey,
    }),
    source,
    bing: state,
    trendBySource: { google: google?.trend ?? [], bing: bingDaily },
    trendWeekly,
    weeklyMetricFields: WEEKLY_METRIC_FIELDS,
  } satisfies SearchPerformanceOverviewData;
}
