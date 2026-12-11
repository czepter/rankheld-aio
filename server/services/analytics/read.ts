import * as gaDailyRepo from "#server/repositories/ga-daily.repo";
import * as gaPropertyRepo from "#server/repositories/ga-property.repo";
import { ServiceError } from "#server/services/errors";
import { requireOwnedProject } from "#server/services/projects/ownership";
import { previousWindow, subtractDaysIso } from "#server/utils/date-window";
import {
  ANALYTICS_STALE_AFTER_DAYS,
  ANALYTICS_SUMMARY_DAYS,
  engagementRate,
  type AnalyticsDateRange,
  type AnalyticsTotals,
} from "~~/shared/utils/analytics-metrics";

import { gateOfProperty } from "./gate";
import { isGoogleOAuthConfigured } from "#server/utils/google-oauth";

export const UNMATCHED_PAGE_SIZE = 100;
const DAY_MS = 86_400_000;

/** A range's totals with the derived rate. */
export type AnalyticsFigures = {
  sessions: number;
  activeUsers: number;
  engagementRate: number | null;
  keyEvents: number;
  revenue: number;
};

export function figuresOf(totals: AnalyticsTotals): AnalyticsFigures {
  return {
    sessions: totals.sessions,
    activeUsers: totals.activeUsers,
    engagementRate: engagementRate(totals.engagedSessions, totals.sessions),
    keyEvents: totals.keyEvents,
    revenue: totals.revenue,
  };
}

/**
 * The dashboard card "Organische Besucher". Reads `ga_daily` only: the last 28
 * days that have stored data, the 28 before, and the daily series. Nothing
 * here calls Google, so a failing transport leaves the card intact.
 */
export async function getAnalyticsSummary(
  userId: string,
  projectCuid: string,
  now: Date = new Date(),
) {
  const project = await requireOwnedProject(userId, projectCuid);
  const property = await gaPropertyRepo.findByProjectIdWithConnection(
    project.id,
  );
  const configured = isGoogleOAuthConfigured();
  const status = gateOfProperty(property);

  if (!property) {
    return {
      configured,
      status,
      hasData: false as const,
      backfillStatus: null,
      disconnectedAt: null,
      lastSyncAt: null,
      stale: false,
      notes: null,
    };
  }

  const bounds = await gaDailyRepo.dateBounds(property.id);
  const lastSyncAt = property.lastSyncAt?.toISOString() ?? null;
  const stale = property.lastSyncAt
    ? now.getTime() - property.lastSyncAt.getTime() >
      ANALYTICS_STALE_AFTER_DAYS * DAY_MS
    : false;
  const common = {
    configured,
    status,
    backfillStatus: property.backfillStatus,
    disconnectedAt: property.disconnectedAt?.toISOString() ?? null,
    lastSyncAt,
    stale,
    notes: property.lastSyncNotes,
    currency: property.currency,
  };

  if (!bounds) return { ...common, hasData: false as const };

  const range: AnalyticsDateRange = {
    startDate: subtractDaysIso(bounds.last, ANALYTICS_SUMMARY_DAYS - 1),
    endDate: bounds.last,
  };
  const previous = previousWindow(range.startDate, range.endDate);

  const [current, before, series] = await Promise.all([
    gaDailyRepo.totalsInRange(property.id, range.startDate, range.endDate),
    gaDailyRepo.totalsInRange(
      property.id,
      previous.startDate,
      previous.endDate,
    ),
    gaDailyRepo.dailySeries(property.id, range.startDate, range.endDate),
  ]);

  return {
    ...common,
    hasData: true as const,
    range,
    previousRange: previous,
    dataThrough: bounds.last,
    current: figuresOf(current),
    previous: figuresOf(before),
    showRevenue: current.revenue > 0,
    series: series.map((day) => ({
      date: day.date,
      sessions: day.sessions,
      activeUsers: day.activeUsers,
      engagementRate: engagementRate(day.engagedSessions, day.sessions),
      keyEvents: day.keyEvents,
      revenue: day.revenue,
    })),
  };
}

export type PageAnalytics = AnalyticsFigures & {
  comparison: AnalyticsFigures;
  range: AnalyticsDateRange;
};

/**
 * "Nach dem Klick" of the page detail: the landing page numbers of the page
 * (and the pages equivalent to it) for the selected range and its comparison
 * range, or null without an analytics property.
 */
export async function getPageAnalytics(args: {
  projectId: number;
  pageIds: number[];
  range: AnalyticsDateRange;
  comparisonRange: AnalyticsDateRange;
}): Promise<PageAnalytics | null> {
  const property = await gaPropertyRepo.findByProjectId(args.projectId);
  if (!property) return null;

  const [current, comparison] = await Promise.all([
    gaDailyRepo.landingTotalsByPageIds(
      property.id,
      args.pageIds,
      args.range.startDate,
      args.range.endDate,
    ),
    gaDailyRepo.landingTotalsByPageIds(
      property.id,
      args.pageIds,
      args.comparisonRange.startDate,
      args.comparisonRange.endDate,
    ),
  ]);

  return {
    ...figuresOf(current),
    comparison: figuresOf(comparison),
    range: args.range,
  };
}

/** Landing pages without a page, for the unmatched list. */
export async function listUnmatchedLandingPages(
  userId: string,
  projectCuid: string,
  query: { startDate: string; endDate: string; page: number },
) {
  const project = await requireOwnedProject(userId, projectCuid);
  const property = await gaPropertyRepo.findByProjectId(project.id);
  if (!property) {
    throw new ServiceError(404, "Google Analytics is not connected", {
      code: "analytics_not_connected",
    });
  }

  const page = Math.max(1, Math.floor(query.page) || 1);
  const [rows, summary] = await Promise.all([
    gaDailyRepo.unmatchedLandingPages(
      property.id,
      query.startDate,
      query.endDate,
      UNMATCHED_PAGE_SIZE,
      (page - 1) * UNMATCHED_PAGE_SIZE,
    ),
    gaDailyRepo.unmatchedSummary(property.id, query.startDate, query.endDate),
  ]);

  return {
    rows,
    total: summary.count,
    unmatchedSessions: summary.sessions,
    totalSessions: summary.totalSessions,
    unmatchedShare:
      summary.totalSessions > 0 ? summary.sessions / summary.totalSessions : 0,
    page,
    pageSize: UNMATCHED_PAGE_SIZE,
    range: { startDate: query.startDate, endDate: query.endDate },
  };
}

export type ArchiveReportKey = "organic_summary" | "landing_pages";

/** The two reports that read the archive instead of asking Google. */
export async function runArchiveReport(
  userId: string,
  projectCuid: string,
  report: ArchiveReportKey,
  params: {
    startDate: string;
    endDate: string;
    limit: number;
    offset: number;
  },
) {
  const project = await requireOwnedProject(userId, projectCuid);
  const property = await gaPropertyRepo.findByProjectIdWithConnection(
    project.id,
  );
  if (!property) {
    throw new ServiceError(409, "Google Analytics is not connected", {
      code: "analytics_not_connected",
    });
  }
  const fetchedAt = property.lastSyncAt?.toISOString() ?? null;
  const notes = noteCodes(property.lastSyncNotes);

  if (report === "organic_summary") {
    const [totals, series] = await Promise.all([
      gaDailyRepo.totalsInRange(property.id, params.startDate, params.endDate),
      gaDailyRepo.dailySeries(property.id, params.startDate, params.endDate),
    ]);
    const rows = series.map((day) => ({
      date: day.date,
      sessions: day.sessions,
      activeUsers: day.activeUsers,
      engagementRate: engagementRate(day.engagedSessions, day.sessions),
      keyEvents: day.keyEvents,
      revenue: day.revenue,
    }));
    return {
      rows: rows.slice(params.offset, params.offset + params.limit),
      total: rows.length,
      cached: false,
      fetchedAt,
      notes,
      summary: figuresOf(totals),
    };
  }

  const { rows, total } = await gaDailyRepo.landingPageAggregates(
    property.id,
    params.startDate,
    params.endDate,
    params.limit,
    params.offset,
  );
  return {
    rows: rows.map((row) => ({
      host: row.host,
      landingPath: row.landingPath,
      matchedPage: row.pageId !== null,
      sessions: row.sessions,
      engagementRate: engagementRate(row.engagedSessions, row.sessions),
      keyEvents: row.keyEvents,
      revenue: row.revenue,
    })),
    total,
    cached: false,
    fetchedAt,
    notes,
  };
}

export function noteCodes(
  notes: { sampled: boolean; thresholded: boolean; otherRow: boolean } | null,
): string[] {
  if (!notes) return [];
  return [
    ...(notes.sampled ? ["sampled"] : []),
    ...(notes.thresholded ? ["thresholded"] : []),
    ...(notes.otherRow ? ["other_row"] : []),
  ];
}
