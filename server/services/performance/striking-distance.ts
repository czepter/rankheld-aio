import * as analyticsDailyRepo from "#server/repositories/analytics-daily.repo";
import * as analyticsSourceRepo from "#server/repositories/analytics-source.repo";
import * as gscDailyRepo from "#server/repositories/gsc-daily.repo";
import * as gscDailyQueryRepo from "#server/repositories/gsc-daily-query.repo";
import * as gscPropertyRepo from "#server/repositories/gsc-property.repo";
import * as keywordQueryRepo from "#server/repositories/keyword-query.repo";
import * as queryInsightsRepo from "#server/repositories/query-insights.repo";
import {
  isAnySourceConfigured,
  isSourceConfigured,
} from "#server/services/analytics/access";
import { gateOfSource } from "#server/services/analytics/gate";
import { mayActorConnectAnalytics } from "#server/services/analytics/connect-access";
import { analyticsSource } from "#server/services/analytics/providers/registry";
import { resolveBrandScope } from "#server/services/gsc/brand";
import {
  indexLandingTotals,
  type LandingValues,
} from "#server/services/performance/landing-values";
import {
  compareQueryPages,
  dailyPositions,
  lookupRange,
  requestedRange,
  resolveWindow,
  scoreStrikingQueries,
  shapeRows,
  sortStrikingQueries,
  strikingDistanceWeights,
  type StrikingDistanceFilters,
} from "#server/services/performance/striking-distance-helpers";
import type { Actor } from "#server/services/context";
import { requireProjectAccess } from "#server/services/projects/access";
import {
  loadTrackedMarkets,
  serpPositionsOf,
} from "#server/services/performance/serp-tracking";
import {
  marketsByQuery,
  toSerp,
} from "#server/services/performance/serp-tracking-helpers";
import { projectDomain } from "#server/services/serp/constants";
import { withDbRetry } from "#server/utils/db-retry";
import type {
  StrikingDistanceQueryDetail,
  StrikingDistanceResponse,
  StrikingDistanceWindow,
} from "~~/shared/types/striking-distance";
import { normalizeProjectKeywordQuery } from "~~/shared/utils/keyword-query-normalize";
import {
  STRIKING_DISTANCE_LIMIT,
  STRIKING_DISTANCE_MAX_POSITION,
  STRIKING_DISTANCE_MIN_IMPRESSIONS,
  STRIKING_DISTANCE_MIN_POSITION,
  STRIKING_DISTANCE_SORTS,
  type StrikingDistanceSort,
} from "~~/shared/utils/striking-distance";

/** Order and page of the list; the percentiles never depend on them. */
export type StrikingDistanceListing = {
  sort?: StrikingDistanceSort;
  limit?: number;
  offset?: number;
};

type AnalyticsSourceRow = Awaited<
  ReturnType<typeof analyticsSourceRepo.findByProjectIdWithConnection>
>;

/**
 * The landing-page values of the window. `null` without connected analytics,
 * and without a single stored row: a value of 0 for every query would only
 * take the same share off all scores. A connection that needs a new grant
 * still counts with the stored data.
 */
export async function landingValuesOf(
  source: AnalyticsSourceRow,
  window: StrikingDistanceWindow,
): Promise<LandingValues | null> {
  if (!source || gateOfSource(source) === "missing") return null;

  const rows = await withDbRetry(() =>
    analyticsDailyRepo.landingPathTotalsInRange(
      source.id,
      window.startDate,
      window.endDate,
    ),
  );

  if (rows.length === 0) return null;

  return indexLandingTotals(
    rows,
    analyticsSource(source.provider).capabilities.engagedSessions.landingPage,
  );
}

/**
 * The Search Console properties of a project and the window a request is
 * evaluated on; the list and the panel of one query use the same.
 */
async function resolveEvaluation(
  projectId: number,
  filters: StrikingDistanceFilters,
  today: Date,
) {
  const propertyRows = await gscPropertyRepo.findByProjectIds([projectId]);
  const propertyIds = propertyRows.map((property) => property.id);

  const syncedAt = propertyRows
    .map((property) => property.lastSyncAt)
    .filter((value): value is Date => value instanceof Date)
    .sort((left, right) => right.getTime() - left.getTime())[0];
  const lastSyncAt = syncedAt ? syncedAt.toISOString() : null;

  if (propertyIds.length === 0) {
    return { propertyIds, lastSyncAt, dataThrough: null, resolved: null };
  }

  const lookup = lookupRange(requestedRange(filters, today));
  const dataThrough = await withDbRetry(() =>
    gscDailyRepo.latestDateInRange(
      propertyIds,
      lookup.startDate,
      lookup.endDate,
    ),
  );

  return {
    propertyIds,
    lastSyncAt,
    dataThrough,
    resolved: resolveWindow(filters, dataThrough, today),
  };
}

/**
 * Queries that rank just behind page one: impression-weighted position of the
 * whole window between 5 and 20, at least 10 impressions, each with a score
 * from demand, value and reachability (RANKH-66b). The first 100 in the chosen
 * order can be listed, a page at a time. Read-only on the archived Search
 * Console and analytics tables; nothing is fetched from Google.
 *
 * The score is computed on request, because range and filters are free, and
 * every part is a percentile among ALL matches. So the statements read all
 * matches, never all queries: one for the matches with their comparison
 * position and best page, one for the landing pages of the window.
 *
 * "Nicht zugeordnet" keywords are deliberately not part of it: that table has
 * neither a query text nor a position, so such a row can never satisfy the
 * band and there would be nothing to optimise.
 *
 * Without a date range from the caller the window is the last 28 days, not the
 * 3 months of the shared performance filter; it is anchored on the newest day
 * that has data, because Google's reporting lag varies.
 */
export async function getProjectStrikingDistance(
  actor: Actor,
  projectCuid: string,
  filters: StrikingDistanceFilters & StrikingDistanceListing,
  today: Date = new Date(),
): Promise<StrikingDistanceResponse> {
  const project = await requireProjectAccess(
    actor,
    projectCuid,
    "project.read",
  );
  const {
    sort = STRIKING_DISTANCE_SORTS[0],
    limit = STRIKING_DISTANCE_LIMIT,
    offset = 0,
  } = filters;

  const [source, evaluation] = await Promise.all([
    analyticsSourceRepo.findByProjectIdWithConnection(project.id),
    resolveEvaluation(project.id, filters, today),
  ]);
  const { propertyIds, lastSyncAt, dataThrough, resolved } = evaluation;
  const gate = gateOfSource(source);
  const canConnect = await mayActorConnectAnalytics(actor);

  const empty: StrikingDistanceResponse = {
    rows: [],
    totalMatches: 0,
    hasProperty: propertyIds.length > 0,
    window: resolved?.window ?? null,
    comparisonWindow: resolved?.comparisonWindow ?? null,
    windowClamped: resolved?.windowClamped ?? false,
    dataThrough,
    lastSyncAt,
    weights: strikingDistanceWeights(gate !== "missing"),
    valueBasis: null,
    analytics: {
      status: gate,
      configured: source
        ? isSourceConfigured(source.provider)
        : isAnySourceConfigured(),
      canConnect,
    },
  };

  if (!resolved) return empty;

  const { window, comparisonWindow } = resolved;
  const brandScope = await resolveBrandScope(project.id, filters.brand);

  const matches = await withDbRetry(() =>
    queryInsightsRepo.strikingDistanceQueries(
      propertyIds,
      window,
      comparisonWindow,
      filters.country,
      {
        minPosition: STRIKING_DISTANCE_MIN_POSITION,
        maxPosition: STRIKING_DISTANCE_MAX_POSITION,
        minImpressions: STRIKING_DISTANCE_MIN_IMPRESSIONS,
      },
      brandScope,
    ),
  );

  if (matches.length === 0) return empty;

  const values = await landingValuesOf(source, window);
  const page = sortStrikingQueries(
    scoreStrikingQueries(matches, {
      values,
      analyticsConnected: gate !== "missing",
    }),
    sort,
  )
    .slice(0, STRIKING_DISTANCE_LIMIT)
    .slice(offset, offset + limit);

  const [idByNormalizedQuery, tracked] = await Promise.all([
    keywordQueryRepo.cuidsByNormalizedQueries(
      project.id,
      page.map((row) => normalizeProjectKeywordQuery(row.query)),
    ),
    loadTrackedMarkets({
      id: project.id,
      domain: projectDomain(project.rootUrl),
    }),
  ]);
  const serpByNormalizedQuery = new Map(
    [...marketsByQuery(tracked.markets)].map(([query, market]) => [
      query,
      toSerp(market),
    ]),
  );

  return {
    ...empty,
    rows: shapeRows({
      rows: page,
      values,
      idByNormalizedQuery,
      serpByNormalizedQuery,
    }),
    totalMatches: matches.length,
    weights: strikingDistanceWeights(values !== null),
    valueBasis: values?.valueBasis ?? null,
  };
}

/**
 * What the panel of one query shows beyond its row: the position per day and
 * the pages that ranked for it, over the same window as the list. Read on
 * demand. `queryText` is matched exactly and needs no match in the band.
 *
 * The daily positions follow the country filter; the pages cannot, because
 * query and page exist only without a country.
 */
export async function getStrikingDistanceQueryDetail(
  userId: string,
  projectCuid: string,
  queryText: string,
  filters: StrikingDistanceFilters,
  today: Date = new Date(),
): Promise<StrikingDistanceQueryDetail> {
  const project = await requireProjectAccess(
    userId,
    projectCuid,
    "project.read",
  );
  const { propertyIds, resolved } = await resolveEvaluation(
    project.id,
    filters,
    today,
  );

  const base: StrikingDistanceQueryDetail = {
    query: queryText,
    hasProperty: propertyIds.length > 0,
    window: resolved?.window ?? null,
    country: filters.country,
    positions: [],
    pages: [],
    pageAttributionCountryScope: "all",
    serpPositions: { desktop: null },
  };

  if (!resolved) return base;

  const { window } = resolved;
  const tracked = { id: project.id, domain: projectDomain(project.rootUrl) };
  const [dayRows, pageRows, serpPositions] = await withDbRetry(async () => {
    // The line belongs to the market the list row shows. A text tracked in
    // several markets would otherwise draw the first one found.
    const market = marketsByQuery(
      (await loadTrackedMarkets(tracked)).markets,
    ).get(normalizeProjectKeywordQuery(queryText));

    return Promise.all([
      gscDailyQueryRepo.queryDetailTrendRows(
        propertyIds,
        window.startDate,
        window.endDate,
        queryText,
        filters.country,
      ),
      gscDailyQueryRepo.aggregatedQueryPagesByQueries(
        propertyIds,
        window.startDate,
        window.endDate,
        [queryText],
      ),
      serpPositionsOf(
        tracked,
        queryText,
        window,
        market
          ? {
              locationCode: market.locationCode,
              languageCode: market.languageCode,
            }
          : null,
      ),
    ]);
  });

  return {
    ...base,
    positions: dailyPositions(window, dayRows),
    pages: pageRows
      .map((row) => ({
        url: row.pageUrl,
        impressions: Number(row.impressions),
        clicks: Number(row.clicks),
        position: Math.round(Number(row.position) * 100) / 100,
      }))
      .sort(compareQueryPages),
    serpPositions,
  };
}
