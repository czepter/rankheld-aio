import * as gaDailyRepo from "#server/repositories/ga-daily.repo";
import * as gaPropertyRepo from "#server/repositories/ga-property.repo";
import * as gscDailyRepo from "#server/repositories/gsc-daily.repo";
import * as gscDailyQueryRepo from "#server/repositories/gsc-daily-query.repo";
import * as gscPropertyRepo from "#server/repositories/gsc-property.repo";
import * as opportunityRepo from "#server/repositories/search-opportunity.repo";
import { getAnalyticsGate } from "#server/services/analytics/gate";
import { asSystem } from "#server/services/context";
import { ServiceError } from "#server/services/errors";
import {
  findProjectByIdAsSystem,
  requireOwnedProject,
} from "#server/services/projects/ownership";
import { subtractDaysIso } from "#server/utils/date-window";
import { withDbRetry } from "#server/utils/db-retry";
import type {
  SearchOpportunitiesResponse,
  SearchOpportunityQuery,
  SearchOpportunityRow,
} from "~~/shared/types/search-opportunities";
import {
  landingPageKey,
  pageUrlKey,
} from "~~/shared/utils/analytics-url-match";
import {
  chooseValueBasis,
  OPPORTUNITY_MAX_POSITION,
  OPPORTUNITY_MIN_IMPRESSIONS,
  OPPORTUNITY_MIN_POSITION,
  OPPORTUNITY_TOP_QUERIES,
  OPPORTUNITY_WEIGHTS,
  OPPORTUNITY_WINDOW_DAYS,
  reachabilityOf,
  scoreOpportunities,
  type OpportunityCandidate,
  type OpportunityLandingTotals,
  type OpportunityValueBasis,
} from "~~/shared/utils/opportunity-score";
import { STRIKING_DISTANCE_MAX_WINDOW_DAYS } from "~~/shared/utils/striking-distance";

export type SearchOpportunitiesComputeSummary = {
  /** Why nothing was ranked, or `ranked` when rows were stored. */
  status:
    | "ranked"
    | "no_analytics"
    | "no_search_console"
    | "no_search_console_data"
    | "no_candidates";
  pages: number;
  valueBasis: OpportunityValueBasis | null;
  window: { startDate: string; endDate: string } | null;
};

const EMPTY_SUMMARY = {
  pages: 0,
  valueBasis: null,
  window: null,
} as const;

/**
 * The page-level ranking of RANKH-66 for one project, written to
 * `search_opportunities` in one transaction. Called by the nightly job.
 *
 * The number of statements does not depend on how many pages the project has:
 * one aggregate over `gsc_daily_query_page`, one over
 * `ga_daily_landing_page`, the pure scoring function and one replace.
 *
 * A project that has no analytics (no property, disconnected, never synced)
 * gets no rows, and rows of an earlier run are removed with it, so a page of
 * numbers never outlives the data it was computed from. Stored days of a
 * disconnected property do not count: the list is only offered with analytics.
 *
 * This is NOT the striking-distance list: that one scores queries and keeps
 * its own band (5 to 20). The band here starts at 4, and the pair is a
 * (query, page) combination.
 */
export async function computeProjectSearchOpportunities(
  projectId: number,
  now: Date = new Date(),
): Promise<SearchOpportunitiesComputeSummary> {
  const project = await findProjectByIdAsSystem(
    asSystem("search-opportunities"),
    projectId,
  );
  if (!project) throw new ServiceError(404, "Project not found");

  const [gaProperty, gscProperties] = await Promise.all([
    gaPropertyRepo.findByProjectId(projectId),
    gscPropertyRepo.findByProjectIds([projectId]),
  ]);

  const hasAnalytics =
    gaProperty !== null &&
    gaProperty.disconnectedAt === null &&
    gaProperty.gaConnectionId !== null &&
    gaProperty.lastSyncAt !== null;
  if (!hasAnalytics) {
    await opportunityRepo.deleteForProject(projectId);
    return { status: "no_analytics", ...EMPTY_SUMMARY };
  }

  const propertyIds = gscProperties.map((property) => property.id);
  if (propertyIds.length === 0) {
    await opportunityRepo.deleteForProject(projectId);
    return { status: "no_search_console", ...EMPTY_SUMMARY };
  }

  // The newest day with data, looked up inside the last 90 days so the scan
  // touches a bounded number of chunks (the rule striking distance follows).
  const today = now.toISOString().slice(0, 10);
  const latestDate = await withDbRetry(() =>
    gscDailyRepo.latestDateInRange(
      propertyIds,
      subtractDaysIso(today, STRIKING_DISTANCE_MAX_WINDOW_DAYS),
      today,
    ),
  );
  if (!latestDate) {
    await opportunityRepo.deleteForProject(projectId);
    return { status: "no_search_console_data", ...EMPTY_SUMMARY };
  }

  const window = {
    startDate: subtractDaysIso(latestDate, OPPORTUNITY_WINDOW_DAYS - 1),
    endDate: latestDate,
  };

  const [pairs, landingTotals] = await withDbRetry(() =>
    Promise.all([
      gscDailyQueryRepo.opportunityPairs(
        propertyIds,
        window.startDate,
        window.endDate,
        {
          minPosition: OPPORTUNITY_MIN_POSITION,
          maxPosition: OPPORTUNITY_MAX_POSITION,
          minImpressions: OPPORTUNITY_MIN_IMPRESSIONS,
          topPerPage: OPPORTUNITY_TOP_QUERIES,
        },
      ),
      gaDailyRepo.landingPathTotalsInRange(
        gaProperty.id,
        window.startDate,
        window.endDate,
      ),
    ]),
  );

  if (pairs.length === 0) {
    await opportunityRepo.replaceForProject(projectId, []);
    return { status: "no_candidates", ...EMPTY_SUMMARY, window };
  }

  // Landing rows summed per normalised host + path. Two spellings of one URL
  // (`/Blog`, `/blog/`) are one page, the rule of `matchLandingPage`.
  const landingByKey = new Map<string, OpportunityLandingTotals>();
  let keyEventsInWindow = 0;
  for (const row of landingTotals) {
    keyEventsInWindow += row.keyEvents;
    const key = landingPageKey(row.host, row.landingPath);
    if (key === null) continue;
    const known = landingByKey.get(key) ?? {
      sessions: 0,
      engagedSessions: 0,
      keyEvents: 0,
    };
    known.sessions += row.sessions;
    known.engagedSessions += row.engagedSessions;
    known.keyEvents += row.keyEvents;
    landingByKey.set(key, known);
  }
  const valueBasis = chooseValueBasis(keyEventsInWindow);

  // The pairs arrive grouped by page, best query first.
  const byPage = new Map<
    string,
    {
      candidate: OpportunityCandidate;
      pageId: number | null;
      topQueries: SearchOpportunityQuery[];
    }
  >();
  for (const pair of pairs) {
    let entry = byPage.get(pair.pageUrl);
    if (!entry) {
      const key = pageUrlKey(pair.pageUrl);
      entry = {
        candidate: {
          pageUrl: pair.pageUrl,
          demandImpressions: pair.pageImpressions,
          avgPosition: pair.pagePositionWeight / pair.pageImpressions,
          candidateQueries: pair.pagePairs,
          landing: key === null ? null : (landingByKey.get(key) ?? null),
        },
        pageId: pair.pageId,
        topQueries: [],
      };
      byPage.set(pair.pageUrl, entry);
    }
    entry.topQueries.push({
      query: pair.query,
      impressions: pair.impressions,
      clicks: pair.clicks,
      position: pair.position,
    });
  }

  const scored = scoreOpportunities(
    [...byPage.values()].map((entry) => entry.candidate),
    { valueBasis },
  );

  await opportunityRepo.replaceForProject(
    projectId,
    scored.map((page) => {
      const entry = byPage.get(page.pageUrl)!;
      return {
        projectId,
        pageUrl: page.pageUrl,
        pageId: entry.pageId,
        windowStart: window.startDate,
        windowEnd: window.endDate,
        demandImpressions: page.demandImpressions,
        candidateQueries: page.candidateQueries,
        avgPosition: page.avgPosition,
        valueBasis,
        valueRaw: page.valueRaw,
        demandPct: page.demandPct,
        valuePct: page.valuePct,
        reachPct: page.reachPct,
        score: page.score,
        topQueries: entry.topQueries,
        computedAt: now,
      };
    }),
  );

  return {
    status: "ranked",
    pages: scored.length,
    valueBasis,
    window,
  };
}

export type SearchOpportunitiesFilters = {
  limit: number;
  offset: number;
  valueMissingOnly: boolean;
};

/**
 * The stored ranking of a project. Reads `search_opportunities` only, never
 * the Search Console or analytics archives, so a page view costs a single
 * indexed read however large those tables are.
 */
export async function getProjectSearchOpportunities(
  userId: string,
  projectCuid: string,
  filters: SearchOpportunitiesFilters,
): Promise<SearchOpportunitiesResponse> {
  const project = await requireOwnedProject(userId, projectCuid);

  const [summary, rows, gate] = await Promise.all([
    opportunityRepo.summaryForProject(project.id),
    opportunityRepo.listByProject(project.id, filters),
    getAnalyticsGate(project.id),
  ]);

  return {
    rows: rows.map(shapeRow),
    total: filters.valueMissingOnly ? summary.valueMissingCount : summary.total,
    valueBasis: summary.valueBasis as OpportunityValueBasis | null,
    valueMissingCount: summary.valueMissingCount,
    window:
      summary.windowStart && summary.windowEnd
        ? { startDate: summary.windowStart, endDate: summary.windowEnd }
        : null,
    computedAt: summary.computedAt?.toISOString() ?? null,
    weights: OPPORTUNITY_WEIGHTS,
    analytics: { status: gate.status, configured: gate.configured },
  };
}

/**
 * The percentile and position columns are single-precision (`real`); four
 * decimals hide the float noise (0.8333333134651184) without losing anything
 * the page or an agent could show.
 */
const round4 = (value: number) => Math.round(value * 10_000) / 10_000;

function shapeRow(
  row: opportunityRepo.SearchOpportunityListRow,
): SearchOpportunityRow {
  return {
    pageUrl: row.pageUrl,
    pageCuid: row.pageCuid,
    pageTitle: row.pageTitle,
    score: row.score,
    demand: {
      raw: row.demandImpressions,
      percentile: round4(row.demandPct),
      weight: OPPORTUNITY_WEIGHTS.demand,
      candidateQueries: row.candidateQueries,
    },
    value: {
      raw: row.valueRaw === null ? null : round4(row.valueRaw),
      percentile: row.valuePct === null ? null : round4(row.valuePct),
      weight: OPPORTUNITY_WEIGHTS.value,
    },
    reachability: {
      raw: round4(reachabilityOf(row.avgPosition)),
      percentile: round4(row.reachPct),
      weight: OPPORTUNITY_WEIGHTS.reach,
      avgPosition: round4(row.avgPosition),
    },
    valueMissing: row.valueRaw === null,
    topQueries: row.topQueries.map((query) => ({
      ...query,
      position: round4(query.position),
    })),
  };
}
