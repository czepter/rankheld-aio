/**
 * The Search Performance area of a project link: the figures of the app's page
 * with every filter at its default (all countries, no brand filter, compared
 * with the previous period), read from stored data by the app's own services.
 */
import * as bingSiteRepo from "#server/repositories/bing-site.repo";
import * as gscPropertyRepo from "#server/repositories/gsc-property.repo";
import { gateOfBingSite } from "#server/services/bing/status";
import { asSystem } from "#server/services/context";
import { getProjectPages } from "#server/services/performance/pages-list";
import { getSearchPerformanceQueryInsights } from "#server/services/performance/search-performance-insights";
import { getProjectQueries } from "#server/services/performance/queries-list";
import { getSearchPerformanceOverview } from "#server/services/performance/search-performance-overview";
import { getSearchPerformanceQueries } from "#server/services/search-performance/queries";
import { GOOGLE_COMBINED_LIMIT } from "#server/services/search-performance/trend";
import { getProjectPerformanceComparisonDateRange } from "#server/utils/project-performance-filters";
import { displayProjectRelativeUrl } from "~~/shared/utils/project-relative-url";
import {
  defaultSearchPerformanceSource,
  searchPerformanceQueryKey,
} from "~~/shared/utils/search-performance-sources";

import type { SystemContext } from "#server/services/context";
import type { SearchPerformanceComparison } from "#server/services/performance/search-performance-overview";
import type { ProjectPerformanceRequestFilters } from "#server/utils/project-performance-filters";
import type {
  ShareFigure,
  ShareSearchPerformanceData,
} from "~~/shared/types/share";
import type { SearchPerformanceSource } from "~~/shared/utils/search-performance-sources";
import type { ShareViewContext, ShareViewResult } from "./context";

const QUERY_LIMIT = 10;
const PAGE_LIMIT = 5;

type QueryFigures = {
  query: string;
  clicks: number;
  position: number | null;
  isSynthetic?: boolean;
};

type PageFigures = {
  id: string | null;
  url: string;
  clicks: number;
  impressions: number;
};

/**
 * The source the app's page shows without one in its address: both while Bing
 * works, else Google; Bing alone without Search Console. Null with neither.
 */
async function connectedSource(
  projectId: number,
): Promise<SearchPerformanceSource | null> {
  const [properties, bing] = await Promise.all([
    gscPropertyRepo.findByProjectIds([projectId]),
    bingSiteRepo.findByProjectIdWithConnection(projectId),
  ]);
  if (properties.length === 0) return bing ? "bing" : null;
  return defaultSearchPerformanceSource({
    connected: bing !== null && bing !== undefined,
    gate: bing ? gateOfBingSite(bing) : "missing",
  });
}

async function listQueries(
  actor: SystemContext,
  projectCuid: string,
  filters: ProjectPerformanceRequestFilters,
  source: SearchPerformanceSource,
): Promise<QueryFigures[]> {
  /* Google's list to the combined list's depth, so that a lookup between two
     periods does not miss a query that ranked low in one of them. */
  const { queries } =
    source === "google"
      ? await getProjectQueries(actor, projectCuid, filters, {
          limit: GOOGLE_COMBINED_LIMIT,
        })
      : await getSearchPerformanceQueries(actor, projectCuid, filters, source);
  /* The "not assigned" row is not a search query. */
  return (queries as QueryFigures[]).filter((row) => !row.isSynthetic);
}

/** Clicks per query, rows that differ only in spelling added up. */
function clicksByKey(rows: readonly QueryFigures[]): Map<string, number> {
  const result = new Map<string, number>();
  for (const row of rows) {
    const key = searchPerformanceQueryKey(row.query);
    result.set(key, (result.get(key) ?? 0) + row.clicks);
  }
  return result;
}

/** A change needs a shown figure and both sides of the comparison. */
function figure(
  value: number | null,
  compared: number | null,
  previous: number | null,
): ShareFigure {
  return value === null || compared === null || previous === null
    ? { value, compared: null, previous: null }
    : { value, compared, previous };
}

function emptyData(): ShareSearchPerformanceData {
  const empty = () => figure(null, null, null);
  return {
    sources: [],
    comparedSources: [],
    clicks: empty(),
    impressions: empty(),
    ctr: empty(),
    position: empty(),
    days: [],
    queries: [],
    pages: [],
    positions: [],
    positionsFrom: null,
  };
}

export async function buildSearchPerformanceView(
  context: ShareViewContext,
): Promise<ShareViewResult<ShareSearchPerformanceData>> {
  const { projectId, projectCuid, domain, from, to, now } = context;
  const source = await connectedSource(projectId);
  if (!source) return { updatedAt: null, data: emptyData() };

  const actor = asSystem("share-search-performance");
  const filters: ProjectPerformanceRequestFilters = {
    country: "all",
    startDate: from,
    endDate: to,
    compare: "previous",
    brand: "all",
  };
  const before = getProjectPerformanceComparisonDateRange(filters);

  let comparison = null as SearchPerformanceComparison | null;
  const overview = await getSearchPerformanceOverview(
    actor,
    projectCuid,
    filters,
    source,
    now,
    (basis) => {
      comparison = basis;
    },
  );
  const queries = await listQueries(actor, projectCuid, filters, source);
  /* As the app's keyword counts: Google alone while Bing's weekly queries do
     not reach over the previous period. */
  const comparedSource = comparison?.queriesCovered
    ? source
    : source === "bing"
      ? null
      : "google";
  let comparedNow = new Map<string, number>();
  let comparedBefore = new Map<string, number>();
  if (comparedSource) {
    comparedNow = clicksByKey(
      comparedSource === source
        ? queries
        : await listQueries(actor, projectCuid, filters, comparedSource),
    );
    comparedBefore = clicksByKey(
      await listQueries(
        actor,
        projectCuid,
        { ...filters, ...before },
        comparedSource,
      ),
    );
  }
  const insights = await getSearchPerformanceQueryInsights(
    actor,
    projectCuid,
    filters,
    source,
  );
  /* The app lists Google's pages from the page list, else from the overview. */
  const pages =
    source === "google"
      ? (
          (await getProjectPages(actor, projectCuid, filters, null, false, now))
            .pages as PageFigures[]
        )
          .filter((page) => page.id && page.clicks > 0)
          .sort((a, b) => b.clicks - a.clicks)
      : (overview.topPages as PageFigures[]).filter((page) => page.clicks > 0);

  const days = new Map<string, { google: number; bing: number }>();
  const addDays = (
    side: "google" | "bing",
    points: readonly { date: string; clicks: number }[],
  ) => {
    for (const point of points) {
      const day = days.get(point.date) ?? { google: 0, bing: 0 };
      day[side] = point.clicks;
      days.set(point.date, day);
    }
  };
  if (source === "all") {
    addDays("google", overview.trendBySource?.google ?? []);
    addDays("bing", overview.trendBySource?.bing ?? []);
  } else {
    addDays(source, overview.trend);
  }
  const dates = [...days.keys()].sort();
  const measured = dates.length > 0;
  const newest = dates.at(-1);

  /* Without impressions before there is nothing to compare with. */
  const current = comparison?.current;
  const previous =
    comparison && comparison.previous.totalImpressions > 0
      ? comparison.previous
      : null;

  return {
    updatedAt: newest ? `${newest}T00:00:00.000Z` : null,
    data: {
      sources: source === "all" ? ["google", "bing"] : [source],
      comparedSources: previous ? comparison!.sources : [],
      clicks: figure(
        measured ? overview.totalClicks : null,
        current?.totalClicks ?? null,
        previous?.totalClicks ?? null,
      ),
      impressions: figure(
        measured ? overview.totalImpressions : null,
        current?.totalImpressions ?? null,
        previous?.totalImpressions ?? null,
      ),
      ctr: figure(
        overview.totalImpressions > 0 ? overview.avgCtr : null,
        current?.avgCtr ?? null,
        previous?.avgCtr ?? null,
      ),
      /* Position 0 stands for "no position". */
      position: figure(
        overview.avgPosition > 0 ? overview.avgPosition : null,
        current?.avgPosition || null,
        previous?.avgPosition || null,
      ),
      days: dates.map((date) => ({
        date,
        google: days.get(date)!.google,
        bing: days.get(date)!.bing,
      })),
      queries: queries.slice(0, QUERY_LIMIT).map((row) => {
        const key = searchPerformanceQueryKey(row.query);
        const compared = comparedNow.get(key);
        const earlier = comparedBefore.get(key);
        const both = compared !== undefined && earlier !== undefined;
        return {
          query: row.query,
          clicks: row.clicks,
          comparedClicks: both ? compared : null,
          previousClicks: both ? earlier : null,
          position: row.position || null,
        };
      }),
      pages: pages.slice(0, PAGE_LIMIT).map((page) => ({
        path: displayProjectRelativeUrl(page.url, domain),
        clicks: page.clicks,
        impressions: page.impressions,
      })),
      positions:
        insights.totalQueries === 0
          ? []
          : insights.positionBuckets.map((bucket) => ({
              key: bucket.bucket,
              clicks: bucket.clicks,
            })),
      /* The insights look back a bounded time, shorter than a long link. */
      positionsFrom: insights.scannedFrom > from ? insights.scannedFrom : null,
    },
  };
}
