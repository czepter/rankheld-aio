import * as analyticsDailyRepo from "#server/repositories/analytics-daily.repo";
import * as analyticsSourceRepo from "#server/repositories/analytics-source.repo";
import * as gscDailyRepo from "#server/repositories/gsc-daily.repo";
import * as gscDailyQueryRepo from "#server/repositories/gsc-daily-query.repo";
import * as gscPropertyRepo from "#server/repositories/gsc-property.repo";
import * as opportunityRepo from "#server/repositories/search-opportunity.repo";
import {
  gateOfProperty,
  getAnalyticsGate,
} from "#server/services/analytics/gate";
import { analyticsSource } from "#server/services/analytics/providers/registry";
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
import { sumNullable } from "~~/shared/utils/analytics-metrics";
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
  type OpportunityValueMissingReason,
  type OpportunityValueBasis,
} from "~~/shared/utils/opportunity-score";
import { STRIKING_DISTANCE_MAX_WINDOW_DAYS } from "~~/shared/utils/striking-distance";

export type SearchOpportunitiesComputeSummary = {
  /**
   * `ranked` and `no_candidates` wrote the project's rows. `no_analytics` and
   * `no_search_console` removed them, because the data they came from is gone.
   * The other states left an existing ranking untouched.
   */
  status:
    | "ranked"
    | "no_candidates"
    | "no_analytics"
    | "no_search_console"
    | "analytics_reauth_required"
    | "analytics_not_synced"
    | "no_search_console_data";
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
 * `analytics_daily_landing_page` (plus one for its day coverage), the pure scoring
 * function and one replace.
 *
 * A good ranking is never destroyed by a bad night. Rows are removed only when
 * the data they stand on is gone: no analytics property, a disconnected one,
 * or no Search Console property. While analytics is connected but cannot
 * deliver (the connection needs a new grant, a sync or the backfill has not
 * completed), the job returns early and the last ranking stays.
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
    analyticsSourceRepo.findByProjectIdWithConnection(projectId),
    gscPropertyRepo.findByProjectIds([projectId]),
  ]);

  // Same reading of the state as the gate: no property, a disconnected one or
  // no connection is `missing`; the rows are removed with it.
  const gate = gateOfProperty(gaProperty);
  if (gate === "missing" || !gaProperty) {
    await opportunityRepo.deleteForProject(projectId);
    return { status: "no_analytics", ...EMPTY_SUMMARY };
  }
  if (gate === "reauth") {
    return { status: "analytics_reauth_required", ...EMPTY_SUMMARY };
  }
  if (
    gaProperty.backfillStatus !== "completed" ||
    gaProperty.lastSyncStatus !== "completed" ||
    gaProperty.lastSyncAt === null
  ) {
    return { status: "analytics_not_synced", ...EMPTY_SUMMARY };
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
  // No Search Console day in 90 days is a sync problem, not an answer: the
  // last ranking stays rather than being replaced by nothing.
  if (!latestDate) {
    return { status: "no_search_console_data", ...EMPTY_SUMMARY };
  }

  const window = {
    startDate: subtractDaysIso(latestDate, OPPORTUNITY_WINDOW_DAYS - 1),
    endDate: latestDate,
  };

  const [pairs, landingTotals, coverage] = await withDbRetry(() =>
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
      analyticsDailyRepo.landingPathTotalsInRange(
        gaProperty.id,
        window.startDate,
        window.endDate,
      ),
      analyticsDailyRepo.landingCoverageInRange(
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
  let engagementInRows = false;
  for (const row of landingTotals) {
    keyEventsInWindow += row.keyEvents ?? 0;
    engagementInRows ||= row.engagedSessions !== null;
    const key = landingPageKey(row.host, row.landingPath);
    if (key === null) continue;
    const known: OpportunityLandingTotals = landingByKey.get(key) ?? {
      sessions: 0,
      engagedSessions: null,
      keyEvents: null,
    };
    known.sessions += row.sessions;
    known.engagedSessions = sumNullable(
      known.engagedSessions,
      row.engagedSessions,
    );
    known.keyEvents = sumNullable(known.keyEvents, row.keyEvents);
    landingByKey.set(key, known);
  }
  // Without a single row the source's capability answers.
  const valueBasis = chooseValueBasis(
    keyEventsInWindow,
    landingTotals.length > 0
      ? engagementInRows
      : analyticsSource(gaProperty.provider).capabilities.engagedSessions
          .landingPage,
  );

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
        valueMissingReason: page.valueMissingReason,
        reachPct: page.reachPct,
        score: page.score,
        topQueries: entry.topQueries,
        gaFirstDay: coverage.firstDay,
        gaLastDay: coverage.lastDay,
        gaDaysWithData: coverage.daysWithData,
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
 *
 * Without a connected analytics property (gate `missing`) nothing is returned,
 * whatever rows an earlier run left behind. A property that needs a new grant
 * (`reauth`) still shows its last ranking; the gate says it is stale.
 */
export async function getProjectSearchOpportunities(
  userId: string,
  projectCuid: string,
  filters: SearchOpportunitiesFilters,
): Promise<SearchOpportunitiesResponse> {
  const project = await requireOwnedProject(userId, projectCuid);
  const gate = await getAnalyticsGate(project.id);
  const analytics = { status: gate.status, configured: gate.configured };

  if (gate.status === "missing") {
    return {
      rows: [],
      total: 0,
      valueBasis: null,
      valueMissingCount: 0,
      window: null,
      analyticsCoverage: null,
      computedAt: null,
      weights: OPPORTUNITY_WEIGHTS,
      analytics,
    };
  }

  const { rows, summary } = await opportunityRepo.readForProject(
    project.id,
    filters,
  );

  return {
    rows: rows.map(shapeRow),
    total: filters.valueMissingOnly ? summary.valueMissingCount : summary.total,
    valueBasis: summary.valueBasis as OpportunityValueBasis | null,
    valueMissingCount: summary.valueMissingCount,
    window:
      summary.windowStart && summary.windowEnd
        ? { startDate: summary.windowStart, endDate: summary.windowEnd }
        : null,
    analyticsCoverage:
      summary.windowStart && summary.windowEnd
        ? {
            firstDay: summary.gaFirstDay,
            lastDay: summary.gaLastDay,
            daysWithData: summary.gaDaysWithData ?? 0,
            windowDays: OPPORTUNITY_WINDOW_DAYS,
          }
        : null,
    computedAt: summary.computedAt?.toISOString() ?? null,
    weights: OPPORTUNITY_WEIGHTS,
    analytics,
  };
}

/**
 * The percentile and position columns are single-precision (`real`); four
 * decimals hide the float noise (0.8333333134651184) without losing anything
 * the page or an agent could show.
 */
const round4 = (value: number) => Math.round(value * 10_000) / 10_000;

function reason(
  row: opportunityRepo.SearchOpportunityListRow,
): OpportunityValueMissingReason {
  return row.valueMissingReason === "too_few_sessions"
    ? "too_few_sessions"
    : "no_landing_page";
}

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
    valueMissingReason: row.valueRaw === null ? reason(row) : null,
    topQueries: row.topQueries.map((query) => ({
      ...query,
      position: round4(query.position),
    })),
  };
}
