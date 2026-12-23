import * as analyticsSourceRepo from "#server/repositories/analytics-source.repo";
import * as gscPropertyRepo from "#server/repositories/gsc-property.repo";
import * as gscDailyQueryRepo from "#server/repositories/gsc-daily-query.repo";
import {
  isAnySourceConfigured,
  isSourceConfigured,
} from "#server/services/analytics/access";
import { gateOfSource } from "#server/services/analytics/gate";
import { mayActorConnectAnalytics } from "#server/services/analytics/connect-access";
import type { Actor } from "#server/services/context";
import { requireProjectAccess } from "#server/services/projects/access";
import { projectDomain } from "#server/services/serp/constants";
import {
  loadTrackedMarkets,
  serpPositionsOf,
  trendOfMarket,
} from "#server/services/performance/serp-tracking";
import {
  filterOptions,
  filterSerpOpportunities,
  marketsInBand,
  scoreMarkets,
  sortSerpOpportunities,
  type SerpOpportunityFilters,
} from "#server/services/performance/serp-opportunities-helpers";
import { lastMeasuredOf } from "#server/services/performance/serp-tracking-helpers";
import { landingValuesOf } from "#server/services/performance/striking-distance";
import { subtractDaysIso } from "#server/utils/date-window";
import { withDbRetry } from "#server/utils/db-retry";
import { normalizeSerpKeyword } from "~~/shared/utils/serp-keyword-normalize";
import type {
  SerpOpportunitiesResponse,
  SerpOpportunityDetail,
} from "~~/shared/types/serp-opportunities";
import {
  SERP_KEYWORD_LIMIT,
  SERP_KEYWORD_SORTS,
  SERP_KEYWORD_TREND_DAYS,
  serpKeywordWeights,
  type SerpKeywordSort,
} from "~~/shared/utils/serp-keyword-score";
import { defaultStrikingDistanceRange } from "~~/shared/utils/striking-distance";

export type SerpOpportunityListing = SerpOpportunityFilters & {
  sort?: SerpKeywordSort;
  limit?: number;
  offset?: number;
};

/**
 * Tracked keywords whose better position (desktop or mobile) is 4 to 20, each
 * with a score from demand, value and reachability: the formula of the query
 * score, with the search volume as demand (RANKH-66b). Keywords without Search
 * Console data are in. Value is what the ranking page did in the last 28 days
 * of analytics. The first 100 in the chosen order can be listed.
 *
 * Every part is a percentile among ALL keywords of the band, so the filters
 * and the page are applied after the scoring.
 */
export async function getProjectSerpOpportunities(
  actor: Actor,
  projectCuid: string,
  listing: SerpOpportunityListing = {},
  today: Date = new Date(),
): Promise<SerpOpportunitiesResponse> {
  const project = await requireProjectAccess(
    actor,
    projectCuid,
    "project.read",
  );
  const {
    sort = SERP_KEYWORD_SORTS[0],
    limit = SERP_KEYWORD_LIMIT,
    offset = 0,
  } = listing;
  const domain = projectDomain(project.rootUrl);

  const [source, loaded] = await Promise.all([
    analyticsSourceRepo.findByProjectIdWithConnection(project.id),
    loadTrackedMarkets({ id: project.id, domain }),
  ]);
  const gate = gateOfSource(source);
  const window = defaultStrikingDistanceRange(today);
  const values = await landingValuesOf(source, window);

  const band = marketsInBand(loaded.markets);
  const scored = scoreMarkets(band, {
    values,
    analyticsConnected: gate !== "missing",
  });
  const matches = sortSerpOpportunities(
    filterSerpOpportunities(scored, listing),
    sort,
  );
  const marketByKey = new Map(band.map((market) => [market.key, market]));
  const sinceDate = subtractDaysIso(window.endDate, SERP_KEYWORD_TREND_DAYS);

  const rows = matches
    .slice(0, SERP_KEYWORD_LIMIT)
    .slice(offset, offset + limit)
    .map((row) => ({
      ...row,
      trend: trendOfMarket(marketByKey.get(row.key)!, loaded, sinceDate),
    }));

  const stamps = loaded.markets
    .map(lastMeasuredOf)
    .filter((stamp): stamp is string => stamp !== null);

  return {
    rows,
    totalMatches: matches.length,
    trackedTotal: loaded.markets.length,
    ...filterOptions(scored),
    lastMeasuredAt:
      stamps.length === 0 ? null : stamps.reduce((a, b) => (a > b ? a : b)),
    weights: serpKeywordWeights(values !== null),
    valueBasis: values?.valueBasis ?? null,
    analytics: {
      status: gate,
      configured: source
        ? isSourceConfigured(source.provider)
        : isAnySourceConfigured(),
      canConnect: await mayActorConnectAnalytics(actor),
    },
  };
}

/**
 * What the panel of one tracked keyword shows beyond its row: the SERP
 * position per measured day of the last 28 days, per device, and the pages
 * Search Console has for the same text in that window.
 */
export async function getSerpOpportunityDetail(
  actor: Actor,
  projectCuid: string,
  keyword: string,
  market: { locationCode: number; languageCode: string } | undefined,
  today: Date = new Date(),
): Promise<SerpOpportunityDetail> {
  const project = await requireProjectAccess(
    actor,
    projectCuid,
    "project.read",
  );
  const window = defaultStrikingDistanceRange(today);
  const tracked = { id: project.id, domain: projectDomain(project.rootUrl) };

  const propertyIds = (
    await gscPropertyRepo.findByProjectIds([project.id])
  ).map((property) => property.id);

  const [serpPositions, pageRows] = await withDbRetry(() =>
    Promise.all([
      serpPositionsOf(tracked, keyword, window, market ?? null),
      propertyIds.length === 0
        ? Promise.resolve([])
        : gscDailyQueryRepo.aggregatedQueryPagesByQueries(
            propertyIds,
            window.startDate,
            window.endDate,
            [normalizeSerpKeyword(keyword)],
          ),
    ]),
  );

  return {
    keyword,
    window,
    serpPositions,
    gsc: {
      hasProperty: propertyIds.length > 0,
      pages: pageRows
        .map((row) => ({
          url: row.pageUrl,
          impressions: Number(row.impressions),
          clicks: Number(row.clicks),
          position: Math.round(Number(row.position) * 100) / 100,
        }))
        .sort(
          (left, right) =>
            right.impressions - left.impressions ||
            right.clicks - left.clicks ||
            (left.url < right.url ? -1 : left.url > right.url ? 1 : 0),
        ),
    },
  };
}
