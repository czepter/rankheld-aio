import type { Actor } from "#server/services/context";
import { createHash } from "node:crypto";

import { componentLogger } from "#server/infra/logger";
import { getRedis } from "#server/infra/redis";
import * as bingCrawlDailyRepo from "#server/repositories/bing-crawl-daily.repo";
import * as bingCrawlIssueRepo from "#server/repositories/bing-crawl-issue.repo";
import * as bingLinkCountRepo from "#server/repositories/bing-link-count.repo";
import * as bingPageWeeklyRepo from "#server/repositories/bing-page-weekly.repo";
import * as bingQueryWeeklyRepo from "#server/repositories/bing-query-weekly.repo";
import * as bingSiteRepo from "#server/repositories/bing-site.repo";
import * as bingTrafficDailyRepo from "#server/repositories/bing-traffic-daily.repo";
import * as pageRepo from "#server/repositories/page.repo";
import { ServiceError } from "#server/services/errors";
import { BingClientError } from "#server/services/bing/errors";
import {
  ctrDeltaPoints,
  ctrFraction,
  ctrPercent,
  percentDelta,
  positionDelta,
  rankChange,
  summarizeWeeks,
  weekLookbackStart,
  weightedPosition,
  wholeWeekAnchorBounds,
  wirePosition,
  type WeekSummary,
} from "#server/services/bing/aggregate";
import { gateOfBingSite } from "#server/services/bing/status";
import { createBingTransportForConnection } from "#server/services/bing/token";
import { loadBrandSpec } from "#server/services/gsc/brand";
import {
  loadKeywordGroupsWithRules,
  loadKeywordQueryCandidates,
  matchGroupQueries,
  type KeywordGroupRecord,
  type KeywordQueryCandidate,
} from "#server/services/groups/keyword-group-shared";
import { loadPageGroupsWithRules } from "#server/services/groups/page-group-metrics";
import { findMatchingPageGroupPages } from "#server/services/groups/page-group-presentation";
import { requireProjectAccess } from "#server/services/projects/access";
import {
  getProjectPerformanceComparisonDateRange,
  type ProjectPerformanceRequestFilters,
} from "#server/utils/project-performance-filters";
import {
  canonicalProjectPageIdentities,
  pageIdentityKey,
  type ProjectPageIdentity,
} from "#server/utils/project-pages";
import { getRateLimiter } from "#server/utils/rate-limiter";
import type {
  BingCrawlData,
  BingCrawlIssuesData,
  BingCrawlResponse,
  BingCrawlIssuesResponse,
  BingCrawlSummary,
  BingExcludedReason,
  BingGroupKind,
  BingGroupRow,
  BingGroupsData,
  BingGroupsResponse,
  BingLinkCountsData,
  BingLinkCountsResponse,
  BingMetricsRow,
  BingOverviewData,
  BingOverviewResponse,
  BingPageDetailResponse,
  BingPageRow,
  BingPagesData,
  BingPagesResponse,
  BingQueriesData,
  BingQueriesResponse,
  BingQueryDetailResponse,
  BingQueryRow,
  BingRead,
  BingSeriesPoint,
  BingUrlLinksData,
  BingUrlLinksResponse,
  BingWeeks,
} from "~~/shared/types/bing";
import { decodeBingIssueFlags } from "~~/shared/utils/bing-issues";
import { classifyBrand } from "~~/shared/utils/brand-match";
import { normalizeProjectKeywordQuery } from "~~/shared/utils/keyword-query-normalize";

import type { ProjectRow } from "#server/repositories/project.repo";
import type { BingCrawlDailyRow } from "#server/repositories/bing-crawl-daily.repo";

const log = componentLogger("bing");

export const BING_LIST_MAX_LIMIT = 500;
export const BING_LIST_DEFAULT_LIMIT = 100;
/** Most rows read at once when a view needs the whole list in memory. */
const BULK_ROW_CAP = 5000;
const BULK_PAGE_SIZE = 1000;
/** What the combined Search Performance tables read of one Bing period. */
export const COMBINED_ROW_CAP = 50_000;
const TOP_LIST_SIZE = 10;
const URL_LINKS_CACHE_SECONDS = 5 * 60;
const URL_LINKS_LIMIT_PER_HOUR = 30;
const URL_LINKS_WINDOW_SECONDS = 60 * 60;

export type SiteContext = {
  project: ProjectRow;
  site: bingSiteRepo.BingSiteRow;
  connection: bingSiteRepo.BingSiteWithConnection["connection"];
  reauthRequired: boolean;
};

export type ListFilters = Pick<
  ProjectPerformanceRequestFilters,
  "country" | "startDate" | "endDate" | "compare" | "brand"
>;

export type BingListOptions = {
  search?: string;
  sort?: "clicks" | "impressions" | "ctr" | "position" | "label";
  direction?: "asc" | "desc";
  limit?: number;
  offset?: number;
};

export async function loadContextForProject(
  project: ProjectRow,
): Promise<SiteContext | null> {
  const row = await bingSiteRepo.findByProjectIdWithConnection(project.id);
  if (!row) return null;
  return {
    project,
    site: row.site,
    connection: row.connection,
    reauthRequired: gateOfBingSite(row) === "reauth",
  };
}

export async function loadContext(
  userId: Actor,
  projectCuid: string,
): Promise<SiteContext | null> {
  const project = await requireProjectAccess(
    userId,
    projectCuid,
    "project.read",
  );
  return loadContextForProject(project);
}

/**
 * The owner check alone, so a route can run it before it validates its query
 * (a foreign project answers 404 whatever the parameters are).
 */
export async function assertBingReadAccess(
  userId: string,
  projectCuid: string,
): Promise<void> {
  await requireProjectAccess(userId, projectCuid, "project.read");
}

function connected<T>(
  context: SiteContext,
  data: T,
  excluded: BingExcludedReason | null = null,
): BingRead<T> {
  return {
    connected: true,
    reauthRequired: context.reauthRequired,
    bingExcludedReason: excluded,
    ...data,
  };
}

/** Bing has no country split; the brand split needs query text. */
export function excludedReason(
  filters: ListFilters,
  options: { brandCapable: boolean },
): BingExcludedReason | null {
  if (filters.country !== "all") return "country_filter";
  if (!options.brandCapable && filters.brand && filters.brand !== "all") {
    return "brand_filter";
  }
  return null;
}

export function toWeeks(summary: WeekSummary): BingWeeks {
  return {
    from: summary.from,
    to: summary.to,
    droppedPartial: summary.droppedPartial,
  };
}

export const NO_WEEKS: BingWeeks = { from: null, to: null, droppedPartial: 0 };

export async function loadWeeks(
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

function clampLimit(limit: number | undefined): number {
  if (!limit || !Number.isFinite(limit)) return BING_LIST_DEFAULT_LIMIT;
  return Math.min(Math.max(Math.floor(limit), 1), BING_LIST_MAX_LIMIT);
}

function clampOffset(offset: number | undefined): number {
  if (!offset || !Number.isFinite(offset) || offset < 0) return 0;
  return Math.floor(offset);
}

/** Pages through a repo list until it is read or the cap is reached. */
async function listAll<Row>(
  fetchPage: (
    limit: number,
    offset: number,
  ) => Promise<{ rows: Row[]; total: number }>,
  cap = BULK_ROW_CAP,
): Promise<Row[]> {
  const rows: Row[] = [];
  while (rows.length < cap) {
    const size = Math.min(BULK_PAGE_SIZE, cap - rows.length);
    const page = await fetchPage(size, rows.length);
    rows.push(...page.rows);
    if (page.rows.length < size || rows.length >= page.total) break;
  }
  return rows;
}

export type WeeklyBounds = { from: string; to: string };

export function listQueriesIn(
  siteId: number,
  bounds: WeeklyBounds,
  cap = BULK_ROW_CAP,
) {
  return listAll(
    (limit, offset) =>
      bingQueryWeeklyRepo.listAggregated(siteId, {
        from: bounds.from,
        to: bounds.to,
        sort: "impressions",
        limit,
        offset,
      }),
    cap,
  );
}

export function listPagesIn(
  siteId: number,
  bounds: WeeklyBounds,
  cap = BULK_ROW_CAP,
) {
  return listAll(
    (limit, offset) =>
      bingPageWeeklyRepo.listAggregated(siteId, {
        from: bounds.from,
        to: bounds.to,
        sort: "impressions",
        limit,
        offset,
      }),
    cap,
  );
}

function metricsOf(
  row: {
    clicks: number;
    impressions: number;
    impressionPosition: number | null;
    clickPosition: number | null;
  },
  previousPosition: number | null | undefined,
): BingMetricsRow {
  return {
    clicks: row.clicks,
    impressions: row.impressions,
    ctr: ctrPercent(row.clicks, row.impressions),
    position: wirePosition(row.impressionPosition),
    clickPosition: wirePosition(row.clickPosition),
    change: rankChange(row.impressionPosition, previousPosition ?? null),
  };
}

async function compareQueryPositions(
  siteId: number,
  bounds: WeeklyBounds | null,
  queries: readonly string[],
): Promise<Map<string, number>> {
  if (!bounds || queries.length === 0) return new Map();
  return bingQueryWeeklyRepo.impressionPositionsByQueries(
    siteId,
    bounds.from,
    bounds.to,
    queries,
  );
}

async function comparePagePositions(
  siteId: number,
  bounds: WeeklyBounds | null,
  urls: readonly string[],
): Promise<Map<string, number>> {
  if (!bounds || urls.length === 0) return new Map();
  return bingPageWeeklyRepo.impressionPositionsByUrls(
    siteId,
    bounds.from,
    bounds.to,
    urls,
  );
}

async function buildQueryRows(
  siteId: number,
  rows: readonly bingQueryWeeklyRepo.BingQueryAggregateRow[],
  bounds: WeeklyBounds,
  previous: ReadonlyMap<string, number | null>,
): Promise<BingQueryRow[]> {
  if (rows.length === 0) return [];
  const [firstSeen, coverage] = await Promise.all([
    bingQueryWeeklyRepo.firstSeenPeriods(
      siteId,
      rows.map((row) => row.query),
    ),
    bingQueryWeeklyRepo.coverage(siteId),
  ]);
  /* Without data from before the period, "first seen in it" says nothing:
     every query would count as new. */
  const hasEarlier =
    coverage.firstPeriod !== null && coverage.firstPeriod < bounds.from;
  return rows.map((row) => {
    const first = firstSeen.get(row.query) ?? row.firstPeriod;
    return {
      id: row.query,
      query: row.query,
      ...metricsOf(row, previous.get(row.query)),
      firstSeenDate: first,
      lastSeenDate: row.lastPeriod,
      isNew: hasEarlier && first >= bounds.from,
    };
  });
}

type ProjectPageLookup = {
  byId: Map<number, ProjectPageIdentity>;
  byKey: Map<string, ProjectPageIdentity>;
};

export async function loadProjectPages(projectId: number): Promise<{
  identities: ProjectPageIdentity[];
  lookup: ProjectPageLookup;
}> {
  const rows = await pageRepo.listByProjectId(projectId);
  const identities: ProjectPageIdentity[] = rows.map((page) => ({
    id: page.id,
    cuid: page.cuid,
    url: page.url,
    title: page.title,
    canonicalUrl: page.canonicalUrl,
    statusCode: page.statusCode,
  }));
  const byKey = new Map<string, ProjectPageIdentity>();
  for (const page of identities) {
    const key = pageIdentityKey(page.url);
    if (key && !byKey.has(key)) byKey.set(key, page);
  }
  return {
    identities,
    lookup: { byId: new Map(identities.map((p) => [p.id, p])), byKey },
  };
}

export function resolvePage(
  lookup: ProjectPageLookup,
  pageId: number | null,
  url: string,
): ProjectPageIdentity | null {
  if (pageId !== null) {
    const byId = lookup.byId.get(pageId);
    if (byId) return byId;
  }
  const key = pageIdentityKey(url);
  return key ? (lookup.byKey.get(key) ?? null) : null;
}

async function buildPageRows(
  siteId: number,
  rows: readonly bingPageWeeklyRepo.BingPageAggregateRow[],
  bounds: WeeklyBounds,
  previous: ReadonlyMap<string, number | null>,
  lookup: ProjectPageLookup,
): Promise<BingPageRow[]> {
  if (rows.length === 0) return [];
  const [firstSeen, coverage] = await Promise.all([
    bingPageWeeklyRepo.firstSeenPeriods(
      siteId,
      rows.map((row) => row.pageUrl),
    ),
    bingPageWeeklyRepo.coverage(siteId),
  ]);
  const hasEarlier =
    coverage.firstPeriod !== null && coverage.firstPeriod < bounds.from;
  return rows.map((row) => {
    const page = resolvePage(lookup, row.pageId, row.pageUrl);
    const first = firstSeen.get(row.pageUrl) ?? row.firstPeriod;
    return {
      id: page?.cuid ?? row.pageUrl,
      url: row.pageUrl,
      pageId: page?.cuid ?? null,
      title: page?.title ?? null,
      ...metricsOf(row, previous.get(row.pageUrl)),
      firstSeenDate: first,
      lastSeenDate: row.lastPeriod,
      isNew: hasEarlier && first >= bounds.from,
    };
  });
}

function toCrawlSummary(row: BingCrawlDailyRow): BingCrawlSummary {
  return {
    date: row.date,
    crawledPages: row.crawledPages,
    crawlErrors: row.crawlErrors,
    inIndex: row.inIndex,
    inLinks: row.inLinks,
    code2xx: row.code2xx,
    code301: row.code301,
    code302: row.code302,
    code4xx: row.code4xx,
    code5xx: row.code5xx,
    allOtherCodes: row.allOtherCodes,
    blockedByRobotsTxt: row.blockedByRobotsTxt,
    containsMalware: row.containsMalware,
  };
}

function sumTraffic(rows: readonly { clicks: number; impressions: number }[]): {
  clicks: number;
  impressions: number;
} {
  let clicks = 0;
  let impressions = 0;
  for (const row of rows) {
    clicks += row.clicks;
    impressions += row.impressions;
  }
  return { clicks, impressions };
}

function emptyOverview(
  projectCuid: string,
  filters: ListFilters,
): BingOverviewData {
  return {
    projectCuid,
    startDate: filters.startDate,
    endDate: filters.endDate,
    compare: filters.compare,
    granularity: { totals: "day", lists: "week" },
    weeks: NO_WEEKS,
    totalClicks: 0,
    totalImpressions: 0,
    avgCtr: 0,
    avgPosition: null,
    clicksDeltaPercent: null,
    impressionsDeltaPercent: null,
    ctrDeltaPoints: null,
    positionDelta: null,
    trend: [],
    topQueries: [],
    topPages: [],
    crawl: null,
    linkTotal: null,
  };
}

/**
 * KPIs, daily trend and the top weekly lists of the Bing site. Clicks and
 * impressions are the daily series; the position is the impression-weighted
 * mean of the weekly query rows over whole weeks. Nothing here is combined
 * with Google figures.
 */
export async function getBingOverview(
  userId: string,
  projectCuid: string,
  filters: ListFilters,
): Promise<BingOverviewResponse> {
  const context = await loadContext(userId, projectCuid);
  if (!context) return { connected: false };

  const excluded = excludedReason(filters, { brandCapable: false });
  if (excluded) {
    return connected(context, emptyOverview(projectCuid, filters), excluded);
  }

  const siteId = context.site.id;
  const comparison = getProjectPerformanceComparisonDateRange(filters);
  const bounds = wholeWeekAnchorBounds(filters.startDate, filters.endDate);
  const compareBounds = wholeWeekAnchorBounds(
    comparison.startDate,
    comparison.endDate,
  );

  const [
    traffic,
    previousTraffic,
    weeks,
    crawl,
    linkDay,
    weeklyNow,
    weeklyBefore,
  ] = await Promise.all([
    bingTrafficDailyRepo.range(siteId, filters.startDate, filters.endDate),
    bingTrafficDailyRepo.range(
      siteId,
      comparison.startDate,
      comparison.endDate,
    ),
    loadWeeks(siteId, filters.startDate, filters.endDate),
    bingCrawlDailyRepo.latest(siteId),
    bingLinkCountRepo.latestCapturedOn(siteId),
    bounds
      ? bingQueryWeeklyRepo.totals(siteId, bounds.from, bounds.to)
      : Promise.resolve(null),
    compareBounds
      ? bingQueryWeeklyRepo.totals(siteId, compareBounds.from, compareBounds.to)
      : Promise.resolve(null),
  ]);

  const current = sumTraffic(traffic);
  const before = sumTraffic(previousTraffic);
  const position = weeklyNow?.impressionPosition ?? null;
  const previousPosition = weeklyBefore?.impressionPosition ?? null;

  const [topQueryRows, topPageRows, linkSeries, project] = await Promise.all([
    bounds
      ? bingQueryWeeklyRepo.listAggregated(siteId, {
          from: bounds.from,
          to: bounds.to,
          sort: "clicks",
          limit: TOP_LIST_SIZE,
          offset: 0,
        })
      : { rows: [], total: 0 },
    bounds
      ? bingPageWeeklyRepo.listAggregated(siteId, {
          from: bounds.from,
          to: bounds.to,
          sort: "clicks",
          limit: TOP_LIST_SIZE,
          offset: 0,
        })
      : { rows: [], total: 0 },
    linkDay
      ? bingLinkCountRepo.totalsSeries(siteId, linkDay, linkDay)
      : Promise.resolve([]),
    loadProjectPages(context.project.id),
  ]);

  const [previousQueries, previousPages] = await Promise.all([
    compareQueryPositions(
      siteId,
      compareBounds,
      topQueryRows.rows.map((row) => row.query),
    ),
    comparePagePositions(
      siteId,
      compareBounds,
      topPageRows.rows.map((row) => row.pageUrl),
    ),
  ]);
  const listBounds = bounds ?? { from: filters.startDate, to: filters.endDate };
  const [topQueries, topPages] = await Promise.all([
    buildQueryRows(siteId, topQueryRows.rows, listBounds, previousQueries),
    buildPageRows(
      siteId,
      topPageRows.rows,
      listBounds,
      previousPages,
      project.lookup,
    ),
  ]);

  const data: BingOverviewData = {
    projectCuid,
    startDate: filters.startDate,
    endDate: filters.endDate,
    compare: filters.compare,
    granularity: { totals: "day", lists: "week" },
    weeks: toWeeks(weeks),
    totalClicks: current.clicks,
    totalImpressions: current.impressions,
    avgCtr: ctrFraction(current.clicks, current.impressions),
    avgPosition: wirePosition(position),
    clicksDeltaPercent: percentDelta(current.clicks, before.clicks),
    impressionsDeltaPercent: percentDelta(
      current.impressions,
      before.impressions,
    ),
    ctrDeltaPoints: ctrDeltaPoints(current, before),
    positionDelta: positionDelta(position, previousPosition),
    trend: traffic.map((row) => ({
      date: row.date,
      clicks: row.clicks,
      impressions: row.impressions,
    })),
    topQueries,
    topPages,
    crawl: crawl ? toCrawlSummary(crawl) : null,
    linkTotal: linkSeries[0]?.total ?? null,
  };
  return connected(context, data);
}

/** Weekly Bing queries, summed over the whole weeks of the period. */
export async function listBingQueries(
  userId: string,
  projectCuid: string,
  filters: ListFilters,
  options: BingListOptions = {},
): Promise<BingQueriesResponse> {
  const context = await loadContext(userId, projectCuid);
  if (!context) return { connected: false };

  const limit = clampLimit(options.limit);
  const offset = clampOffset(options.offset);
  const empty: BingQueriesData = {
    queries: [],
    total: 0,
    limit,
    offset,
    weeks: NO_WEEKS,
    granularity: "week",
  };
  const excluded = excludedReason(filters, { brandCapable: true });
  if (excluded) return connected(context, empty, excluded);

  const siteId = context.site.id;
  const bounds = wholeWeekAnchorBounds(filters.startDate, filters.endDate);
  const weeks = toWeeks(
    await loadWeeks(siteId, filters.startDate, filters.endDate),
  );
  if (!bounds) return connected(context, { ...empty, weeks });

  const comparison = getProjectPerformanceComparisonDateRange(filters);
  const compareBounds = wholeWeekAnchorBounds(
    comparison.startDate,
    comparison.endDate,
  );
  const listOptions = {
    from: bounds.from,
    to: bounds.to,
    search: options.search,
    sort: options.sort,
    direction: options.direction,
  };

  let rows: bingQueryWeeklyRepo.BingQueryAggregateRow[];
  let total: number;
  if (filters.brand && filters.brand !== "all") {
    /* The brand predicate runs on the query text, so it cannot be a SQL
       paging clause: read the ordered list, filter, then page. */
    const { spec } = await loadBrandSpec(context.project.id);
    const segment = filters.brand === "branded" ? "brand" : "non_brand";
    const all = await listAll((pageLimit, pageOffset) =>
      bingQueryWeeklyRepo.listAggregated(siteId, {
        ...listOptions,
        limit: pageLimit,
        offset: pageOffset,
      }),
    );
    const matching = all.filter(
      (row) => classifyBrand(row.query, spec) === segment,
    );
    total = matching.length;
    rows = matching.slice(offset, offset + limit);
  } else {
    const page = await bingQueryWeeklyRepo.listAggregated(siteId, {
      ...listOptions,
      limit,
      offset,
    });
    rows = page.rows;
    total = page.total;
  }

  const previous = await compareQueryPositions(
    siteId,
    compareBounds,
    rows.map((row) => row.query),
  );
  const queries = await buildQueryRows(siteId, rows, bounds, previous);
  return connected(context, {
    queries,
    total,
    limit,
    offset,
    weeks,
    granularity: "week" as const,
  });
}

function seriesPoint(row: {
  periodDate: string;
  clicks: number;
  impressions: number;
  avgClickPosition: number | null;
  avgImpressionPosition: number | null;
}): BingSeriesPoint {
  return {
    date: row.periodDate,
    clicks: row.clicks,
    impressions: row.impressions,
    ctr: ctrPercent(row.clicks, row.impressions),
    position: wirePosition(
      row.avgImpressionPosition && row.avgImpressionPosition > 0
        ? row.avgImpressionPosition
        : null,
    ),
    clickPosition: wirePosition(
      row.clicks > 0 && row.avgClickPosition && row.avgClickPosition > 0
        ? row.avgClickPosition
        : null,
    ),
  };
}

/** The weekly series of one query over the whole weeks of the period. */
export async function getBingQuery(
  userId: string,
  projectCuid: string,
  filters: ListFilters,
  query: string,
): Promise<BingQueryDetailResponse> {
  const context = await loadContext(userId, projectCuid);
  if (!context) return { connected: false };
  const empty = {
    query,
    series: [] as BingSeriesPoint[],
    weeks: NO_WEEKS,
    granularity: "week" as const,
  };
  const excluded = excludedReason(filters, { brandCapable: true });
  if (excluded) return connected(context, empty, excluded);

  const bounds = wholeWeekAnchorBounds(filters.startDate, filters.endDate);
  const weeks = toWeeks(
    await loadWeeks(context.site.id, filters.startDate, filters.endDate),
  );
  if (!bounds) return connected(context, { ...empty, weeks });
  const rows = await bingQueryWeeklyRepo.findQuery(
    context.site.id,
    query,
    bounds.from,
    bounds.to,
  );
  return connected(context, {
    query,
    series: rows.map(seriesPoint),
    weeks,
    granularity: "week" as const,
  });
}

/** Weekly Bing pages, matched to project pages where the URL allows it. */
export async function listBingPages(
  userId: string,
  projectCuid: string,
  filters: ListFilters,
  options: BingListOptions = {},
): Promise<BingPagesResponse> {
  const context = await loadContext(userId, projectCuid);
  if (!context) return { connected: false };

  const limit = clampLimit(options.limit);
  const offset = clampOffset(options.offset);
  const empty: BingPagesData = {
    pages: [],
    total: 0,
    limit,
    offset,
    weeks: NO_WEEKS,
    granularity: "week",
  };
  const excluded = excludedReason(filters, { brandCapable: false });
  if (excluded) return connected(context, empty, excluded);

  const siteId = context.site.id;
  const bounds = wholeWeekAnchorBounds(filters.startDate, filters.endDate);
  const weeks = toWeeks(
    await loadWeeks(siteId, filters.startDate, filters.endDate),
  );
  if (!bounds) return connected(context, { ...empty, weeks });

  const comparison = getProjectPerformanceComparisonDateRange(filters);
  const compareBounds = wholeWeekAnchorBounds(
    comparison.startDate,
    comparison.endDate,
  );
  const page = await bingPageWeeklyRepo.listAggregated(siteId, {
    from: bounds.from,
    to: bounds.to,
    search: options.search,
    sort: options.sort,
    direction: options.direction,
    limit,
    offset,
  });
  const [previous, project] = await Promise.all([
    comparePagePositions(
      siteId,
      compareBounds,
      page.rows.map((row) => row.pageUrl),
    ),
    loadProjectPages(context.project.id),
  ]);
  const pages = await buildPageRows(
    siteId,
    page.rows,
    bounds,
    previous,
    project.lookup,
  );
  return connected(context, {
    pages,
    total: page.total,
    limit,
    offset,
    weeks,
    granularity: "week" as const,
  });
}

/** The weekly series of one page URL over the whole weeks of the period. */
export async function getBingPage(
  userId: string,
  projectCuid: string,
  filters: ListFilters,
  url: string,
): Promise<BingPageDetailResponse> {
  const context = await loadContext(userId, projectCuid);
  if (!context) return { connected: false };
  const empty = {
    url,
    pageId: null as string | null,
    series: [] as BingSeriesPoint[],
    weeks: NO_WEEKS,
    granularity: "week" as const,
  };
  const excluded = excludedReason(filters, { brandCapable: false });
  if (excluded) return connected(context, empty, excluded);

  const bounds = wholeWeekAnchorBounds(filters.startDate, filters.endDate);
  const weeks = toWeeks(
    await loadWeeks(context.site.id, filters.startDate, filters.endDate),
  );
  if (!bounds) return connected(context, { ...empty, weeks });
  const [rows, project] = await Promise.all([
    bingPageWeeklyRepo.findPage(context.site.id, url, bounds.from, bounds.to),
    loadProjectPages(context.project.id),
  ]);
  const page = resolvePage(
    project.lookup,
    rows.find((row) => row.pageId !== null)?.pageId ?? null,
    url,
  );
  return connected(context, {
    url,
    pageId: page?.cuid ?? null,
    series: rows.map(seriesPoint),
    weeks,
    granularity: "week" as const,
  });
}

export type MemberSums = {
  clicks: number;
  impressions: number;
  positions: { value: number | null; weight: number }[];
};

function addToSums(
  map: Map<string, MemberSums>,
  key: string,
  row: {
    clicks: number;
    impressions: number;
    impressionPosition: number | null;
  },
): void {
  const sums = map.get(key) ?? { clicks: 0, impressions: 0, positions: [] };
  sums.clicks += row.clicks;
  sums.impressions += row.impressions;
  sums.positions.push({
    value: row.impressionPosition,
    weight: row.impressions,
  });
  map.set(key, sums);
}

export function groupRow(
  groupId: string,
  name: string,
  members: readonly (MemberSums | undefined)[],
): BingGroupRow {
  let clicks = 0;
  let impressions = 0;
  let matched = 0;
  const positions: MemberSums["positions"] = [];
  for (const member of members) {
    if (!member) continue;
    matched += 1;
    clicks += member.clicks;
    impressions += member.impressions;
    positions.push(...member.positions);
  }
  return {
    groupId,
    name,
    clicks,
    impressions,
    ctr: ctrPercent(clicks, impressions),
    position: wirePosition(weightedPosition(positions)),
    matchedMembers: matched,
    totalMembers: members.length,
  };
}

/**
 * Per group the Bing clicks and impressions summed over the member queries or
 * pages on whole weeks. Membership comes from the existing group rules (read
 * only); a member without a Bing row counts in `totalMembers` only.
 */
export async function listBingGroups(
  userId: string,
  projectCuid: string,
  filters: ListFilters,
  kind: BingGroupKind,
  groupCuid?: string,
): Promise<BingGroupsResponse> {
  const context = await loadContext(userId, projectCuid);
  if (!context) return { connected: false };
  const empty: BingGroupsData = {
    kind,
    groups: [],
    weeks: NO_WEEKS,
    granularity: "week",
  };
  const excluded = excludedReason(filters, { brandCapable: false });
  if (excluded) return connected(context, empty, excluded);

  const siteId = context.site.id;
  const bounds = wholeWeekAnchorBounds(filters.startDate, filters.endDate);
  const weeks = toWeeks(
    await loadWeeks(siteId, filters.startDate, filters.endDate),
  );
  const projectId = context.project.id;

  const groups =
    kind === "query"
      ? await loadKeywordGroupsWithRules(projectId)
      : await loadPageGroupsWithRules(projectId);
  const wanted = groupCuid
    ? groups.filter((group) => group.cuid === groupCuid)
    : groups;
  if (wanted.length === 0 || !bounds) {
    return connected(context, { ...empty, weeks });
  }

  const rows =
    kind === "query"
      ? await buildQueryGroupRows(
          siteId,
          projectId,
          bounds,
          wanted as Awaited<ReturnType<typeof loadKeywordGroupsWithRules>>,
        )
      : await buildPageGroupRows(
          siteId,
          projectId,
          bounds,
          wanted as Awaited<ReturnType<typeof loadPageGroupsWithRules>>,
        );
  rows.sort((a, b) => b.clicks - a.clicks || a.name.localeCompare(b.name));
  return connected(context, {
    kind,
    groups: rows,
    weeks,
    granularity: "week" as const,
  });
}

/**
 * Per normalized query the Bing sums over the bounds, and the candidate set
 * group rules run over: the project's queries plus the ones only Bing reports.
 * Callers scanning multiple windows may pass `preloadedCandidates` to avoid
 * repeated `keyword_queries` dumps while still unioning each window's own
 * Bing-only queries, or pass `{ includeUniverse: false }` when only `sums` is
 * consumed.
 */
export async function collectBingQuerySums(
  siteId: number,
  projectId: number,
  bounds: WeeklyBounds,
  cap = BULK_ROW_CAP,
  preloadedCandidates?: readonly KeywordQueryCandidate[],
  options?: { includeUniverse?: boolean },
): Promise<{
  sums: Map<string, MemberSums>;
  universe: KeywordQueryCandidate[];
}> {
  const includeUniverse = options?.includeUniverse ?? true;
  const [bingRows, candidates] = includeUniverse
    ? await Promise.all([
        listQueriesIn(siteId, bounds, cap),
        preloadedCandidates !== undefined
          ? Promise.resolve(preloadedCandidates)
          : loadKeywordQueryCandidates(projectId),
      ])
    : [await listQueriesIn(siteId, bounds, cap), [] as const];
  const sums = new Map<string, MemberSums>();
  for (const row of bingRows) {
    addToSums(sums, normalizeProjectKeywordQuery(row.query), row);
  }
  if (!includeUniverse) {
    return { sums, universe: [] };
  }
  /* Group rules can match a query only Bing reports, so the candidate set is
     the project's queries plus Bing's. */
  const universe = new Map(
    candidates.map((candidate) => [candidate.normalizedQuery, candidate]),
  );
  for (const row of bingRows) {
    const normalizedQuery = normalizeProjectKeywordQuery(row.query);
    if (!universe.has(normalizedQuery)) {
      universe.set(normalizedQuery, {
        query: row.query,
        normalizedQuery,
        cuid: normalizedQuery,
      });
    }
  }
  return { sums, universe: [...universe.values()] };
}

export async function buildQueryGroupRows(
  siteId: number,
  projectId: number,
  bounds: WeeklyBounds,
  groups: readonly KeywordGroupRecord[],
  cap = BULK_ROW_CAP,
  preloadedCandidates?: readonly KeywordQueryCandidate[],
): Promise<BingGroupRow[]> {
  const { sums, universe } = await collectBingQuerySums(
    siteId,
    projectId,
    bounds,
    cap,
    preloadedCandidates,
  );
  return groups.map((group) => {
    const { matched } = matchGroupQueries(group, universe);
    return groupRow(
      group.cuid,
      group.name,
      matched.map((member) => sums.get(member.normalizedQuery)),
    );
  });
}

async function buildPageGroupRows(
  siteId: number,
  projectId: number,
  bounds: WeeklyBounds,
  groups: Awaited<ReturnType<typeof loadPageGroupsWithRules>>,
): Promise<BingGroupRow[]> {
  const [bingRows, project] = await Promise.all([
    listPagesIn(siteId, bounds),
    loadProjectPages(projectId),
  ]);
  const sums = new Map<string, MemberSums>();
  for (const row of bingRows) {
    addToSums(sums, pageIdentityKey(row.pageUrl) ?? row.pageUrl, row);
  }
  const candidates = canonicalProjectPageIdentities(project.identities).map(
    (page) => ({
      id: page.cuid,
      url: page.url,
      title: page.title ?? null,
      clicks: 0,
      impressions: 0,
      ctr: 0,
      position: null,
    }),
  );
  const known = new Set(
    candidates.map((page) => pageIdentityKey(page.url) ?? page.url),
  );
  for (const row of bingRows) {
    const key = pageIdentityKey(row.pageUrl) ?? row.pageUrl;
    if (known.has(key)) continue;
    known.add(key);
    candidates.push({
      id: row.pageUrl,
      url: row.pageUrl,
      title: null,
      clicks: 0,
      impressions: 0,
      ctr: 0,
      position: null,
    });
  }
  return groups.map((group) => {
    const { matched } = findMatchingPageGroupPages(group, candidates);
    return groupRow(
      group.cuid,
      group.name,
      matched.map((member) =>
        sums.get(pageIdentityKey(member.url) ?? member.url),
      ),
    );
  });
}

/** Latest crawl figures, their series, issue counts and link totals. */
export async function getBingCrawl(
  userId: string,
  projectCuid: string,
  filters: ListFilters,
): Promise<BingCrawlResponse> {
  const context = await loadContext(userId, projectCuid);
  if (!context) return { connected: false };
  const siteId = context.site.id;

  const linkDay = await bingLinkCountRepo.latestCapturedOn(siteId);
  const [latest, series, issueDay, byHttpCode, history, linkSeries, linkNow] =
    await Promise.all([
      bingCrawlDailyRepo.latest(siteId),
      bingCrawlDailyRepo.range(siteId, filters.startDate, filters.endDate),
      bingCrawlIssueRepo.latestCapturedOn(siteId),
      bingCrawlIssueRepo.countsByCode(siteId),
      bingCrawlIssueRepo.dailyCounts(siteId, 60),
      bingLinkCountRepo.totalsSeries(
        siteId,
        filters.startDate,
        filters.endDate,
      ),
      linkDay
        ? bingLinkCountRepo.totalsSeries(siteId, linkDay, linkDay)
        : Promise.resolve([]),
    ]);

  const data: BingCrawlData = {
    latest: latest ? toCrawlSummary(latest) : null,
    series: series.map(toCrawlSummary),
    issues: {
      capturedOn: issueDay,
      total: byHttpCode.reduce((sum, row) => sum + row.count, 0),
      byHttpCode,
      history: [...history].reverse(),
    },
    links: {
      capturedOn: linkDay,
      total: linkNow[0]?.total ?? null,
      series: linkSeries,
    },
  };
  return connected(context, data);
}

/** The newest crawl issue snapshot, paged, with the flags decoded. */
export async function listBingCrawlIssues(
  userId: string,
  projectCuid: string,
  options: { limit?: number; offset?: number; flag?: number } = {},
): Promise<BingCrawlIssuesResponse> {
  const context = await loadContext(userId, projectCuid);
  if (!context) return { connected: false };
  const limit = clampLimit(options.limit);
  const offset = clampOffset(options.offset);
  const snapshot = await bingCrawlIssueRepo.latestSnapshot(context.site.id, {
    limit,
    offset,
    flag: options.flag,
  });
  const data: BingCrawlIssuesData = {
    capturedOn: snapshot.capturedOn,
    issues: snapshot.rows.map((row) => ({
      url: row.url,
      httpCode: row.httpCode,
      flags: row.issuesFlags ?? 0,
      issues: decodeBingIssueFlags(row.issuesFlags),
      inLinks: row.inLinks,
    })),
    total: snapshot.total,
    limit,
    offset,
  };
  return connected(context, data);
}

/** The newest inbound link count snapshot of the site's own URLs. */
export async function listBingLinkCounts(
  userId: string,
  projectCuid: string,
  options: { limit?: number; offset?: number; search?: string } = {},
): Promise<BingLinkCountsResponse> {
  const context = await loadContext(userId, projectCuid);
  if (!context) return { connected: false };
  const limit = clampLimit(options.limit);
  const offset = clampOffset(options.offset);
  const snapshot = await bingLinkCountRepo.latestSnapshot(context.site.id, {
    limit,
    offset,
    search: options.search,
  });
  const project =
    snapshot.rows.length > 0
      ? await loadProjectPages(context.project.id)
      : null;
  const data: BingLinkCountsData = {
    capturedOn: snapshot.capturedOn,
    links: snapshot.rows.map((row) => ({
      url: row.pageUrl,
      linkCount: row.linkCount,
      pageId: project
        ? (resolvePage(project.lookup, row.pageId ?? null, row.pageUrl)?.cuid ??
          null)
        : null,
    })),
    total: snapshot.total,
    limit,
    offset,
  };
  return connected(context, data);
}

function hostOf(value: string): string | null {
  try {
    return new URL(value).hostname.toLowerCase().replace(/^www\./, "");
  } catch {
    return null;
  }
}

function toServiceError(error: BingClientError): ServiceError {
  switch (error.code) {
    case "AUTH_ERROR":
      return new ServiceError(409, "bing_reauth_required");
    case "PERMISSION_ERROR":
      return new ServiceError(403, "bing_permission_denied");
    case "RATE_LIMIT":
      return new ServiceError(429, "bing_rate_limited");
    case "SITE_NOT_FOUND":
      return new ServiceError(404, "bing_site_not_found");
    case "BAD_REQUEST":
      return new ServiceError(400, "bing_bad_request");
    default:
      return new ServiceError(502, "bing_unavailable");
  }
}

async function urlLinksAllowed(
  userId: string,
  projectCuid: string,
): Promise<boolean> {
  try {
    const limiter = await getRateLimiter();
    const { allowed } = await limiter.checkRateLimit(
      `bing:url-links:${userId}:${projectCuid}`,
      1,
      URL_LINKS_LIMIT_PER_HOUR,
      URL_LINKS_WINDOW_SECONDS,
    );
    return allowed;
  } catch (error) {
    log.warn({ err: error }, "bing url links rate limit check failed");
    return true;
  }
}

/**
 * Inbound links of one URL of the site, read live from Bing (cached for five
 * minutes). The only read that calls Bing; every other one reads stored data.
 */
export async function getBingUrlLinks(
  userId: string,
  projectCuid: string,
  input: { url: string; page?: number },
): Promise<BingUrlLinksResponse> {
  const context = await loadContext(userId, projectCuid);
  if (!context) return { connected: false };

  const page = Math.max(0, Math.floor(input.page ?? 0));
  const siteHost = hostOf(context.site.siteUrl);
  const urlHost = hostOf(input.url);
  if (!urlHost || (siteHost && urlHost !== siteHost)) {
    throw new ServiceError(400, "bing_url_other_host");
  }
  if (!context.connection || context.reauthRequired) {
    throw new ServiceError(409, "bing_reauth_required");
  }

  const cacheKey = `bing:url-links:${context.site.id}:${createHash("sha256")
    .update(`${input.url}\n${page}`)
    .digest("hex")
    .slice(0, 32)}`;
  const redis = getRedis();
  try {
    const cached = await redis.get(cacheKey);
    if (cached) {
      return connected(context, JSON.parse(cached) as BingUrlLinksData);
    }
  } catch (error) {
    log.warn({ err: error }, "bing url links cache read failed");
  }

  if (!(await urlLinksAllowed(userId, projectCuid))) {
    throw new ServiceError(429, "bing_rate_limited");
  }

  let data: BingUrlLinksData;
  try {
    const transport = await createBingTransportForConnection(
      context.connection,
    );
    const result = await transport.getUrlLinks(
      context.site.siteUrl,
      input.url,
      page,
    );
    data = {
      url: input.url,
      page,
      totalPages: result.totalPages,
      links: result.details.map((detail) => ({
        url: detail.url,
        anchorText: detail.anchorText,
      })),
    };
  } catch (error) {
    if (error instanceof BingClientError) throw toServiceError(error);
    throw error;
  }

  try {
    await redis.set(
      cacheKey,
      JSON.stringify(data),
      "EX",
      URL_LINKS_CACHE_SECONDS,
    );
  } catch (error) {
    log.warn({ err: error }, "bing url links cache write failed");
  }
  return connected(context, data);
}
