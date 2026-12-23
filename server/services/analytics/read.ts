import * as analyticsDailyRepo from "#server/repositories/analytics-daily.repo";
import * as analyticsSourceRepo from "#server/repositories/analytics-source.repo";
import * as syncEventRepo from "#server/repositories/sync-event.repo";
import { ServiceError } from "#server/services/errors";
import { requireProjectAccess } from "#server/services/projects/access";
import { previousWindow, subtractDaysIso } from "#server/utils/date-window";
import {
  ANALYTICS_STALE_AFTER_DAYS,
  ANALYTICS_SUMMARY_DAYS,
  engagementRate,
  type AnalyticsDateRange,
  type AnalyticsSyncNotes,
  type AnalyticsTotals,
} from "~~/shared/utils/analytics-metrics";

import type { AnalyticsProviderId } from "~~/shared/utils/analytics-sources";

import { isAnySourceConfigured, isSourceConfigured } from "./access";
import { analyticsAccessOfSource, mayConnectAnalytics } from "./connect-access";
import { gateOfSource } from "./gate";
import { analyticsSource, settleTotals } from "./providers/registry";

export const UNMATCHED_PAGE_SIZE = 100;
const DAY_MS = 86_400_000;

/** A range's totals with the derived rate. */
export type AnalyticsFigures = {
  sessions: number;
  activeUsers: number;
  engagementRate: number | null;
  keyEvents: number | null;
  revenue: number | null;
};

/** What a reader needs to know about where the numbers come from. */
export function sourceFields(provider: AnalyticsProviderId) {
  const source = analyticsSource(provider);
  return {
    provider,
    providerName: source.name,
    capabilities: source.capabilities,
    engagementBasis: source.engagementBasis,
  };
}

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
 * The dashboard card "Organische Besucher". Reads `analytics_daily` only: the
 * last `days` days that have stored data (28 unless asked otherwise), as many
 * before, and the daily series. Nothing here calls Google, so a failing
 * transport leaves the card intact.
 */
export async function getAnalyticsSummary(
  userId: string,
  projectCuid: string,
  now: Date = new Date(),
  days: number = ANALYTICS_SUMMARY_DAYS,
) {
  const project = await requireProjectAccess(
    userId,
    projectCuid,
    "project.read",
  );
  const property = await analyticsSourceRepo.findByProjectIdWithConnection(
    project.id,
  );
  const configured = property
    ? isSourceConfigured(property.provider)
    : isAnySourceConfigured();
  const status = gateOfSource(property);
  const access = await analyticsAccessOfSource(
    await mayConnectAnalytics(userId),
    property,
  );

  if (!property) {
    return {
      access,
      configured,
      status,
      hasData: false as const,
      backfillStatus: null,
      disconnectedAt: null,
      lastSyncAt: null,
      stale: false,
      notes: null,
      provider: null,
      providerName: null,
      siteName: null,
      capabilities: null,
      engagementBasis: null,
    };
  }

  const bounds = await analyticsDailyRepo.dateBounds(property.id);
  const lastSyncAt = property.lastSyncAt?.toISOString() ?? null;
  const stale = property.lastSyncAt
    ? now.getTime() - property.lastSyncAt.getTime() >
      ANALYTICS_STALE_AFTER_DAYS * DAY_MS
    : false;
  const common = {
    access,
    ...sourceFields(property.provider),
    siteName: property.siteName,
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
    startDate: subtractDaysIso(bounds.last, days - 1),
    endDate: bounds.last,
  };
  const previous = previousWindow(range.startDate, range.endDate);

  const [current, before, series] = await Promise.all([
    analyticsDailyRepo.totalsInRange(
      property.id,
      range.startDate,
      range.endDate,
    ),
    analyticsDailyRepo.totalsInRange(
      property.id,
      previous.startDate,
      previous.endDate,
    ),
    analyticsDailyRepo.dailySeries(property.id, range.startDate, range.endDate),
  ]);

  return {
    ...common,
    hasData: true as const,
    range,
    previousRange: previous,
    /* A comparison range starting before this is only partly stored. */
    dataFrom: bounds.first,
    dataThrough: bounds.last,
    current: figuresOf(settleTotals(current, property.provider, "day")),
    previous: figuresOf(settleTotals(before, property.provider, "day")),
    showRevenue: (current.revenue ?? 0) > 0,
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

export type PageAnalytics = AnalyticsFigures &
  ReturnType<typeof sourceFields> & {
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
  const property = await analyticsSourceRepo.findByProjectId(args.projectId);
  if (!property) return null;

  const [current, comparison] = await Promise.all([
    analyticsDailyRepo.landingTotalsByPageIds(
      property.id,
      args.pageIds,
      args.range.startDate,
      args.range.endDate,
    ),
    analyticsDailyRepo.landingTotalsByPageIds(
      property.id,
      args.pageIds,
      args.comparisonRange.startDate,
      args.comparisonRange.endDate,
    ),
  ]);

  return {
    ...sourceFields(property.provider),
    ...figuresOf(settleTotals(current, property.provider, "landingPage")),
    comparison: figuresOf(
      settleTotals(comparison, property.provider, "landingPage"),
    ),
    range: args.range,
  };
}

/** Landing pages without a page, for the unmatched list. */
export async function listUnmatchedLandingPages(
  userId: string,
  projectCuid: string,
  query: { startDate: string; endDate: string; page: number },
) {
  const project = await requireProjectAccess(
    userId,
    projectCuid,
    "project.read",
  );
  const property = await analyticsSourceRepo.findByProjectId(project.id);
  if (!property) {
    throw new ServiceError(404, "Analytics is not connected", {
      code: "analytics_not_connected",
    });
  }

  const page = Math.max(1, Math.floor(query.page) || 1);
  const [rows, summary] = await Promise.all([
    analyticsDailyRepo.unmatchedLandingPages(
      property.id,
      query.startDate,
      query.endDate,
      UNMATCHED_PAGE_SIZE,
      (page - 1) * UNMATCHED_PAGE_SIZE,
    ),
    analyticsDailyRepo.unmatchedSummary(
      property.id,
      query.startDate,
      query.endDate,
    ),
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

const SYNC_EVENT_TYPES = [
  "ga-backfill-complete",
  "ga-incremental-complete",
] as const;

/** The finished analytics syncs of a project, newest first. */
export async function listAnalyticsSyncEvents(
  userId: string,
  projectCuid: string,
  page: { cursor?: number | null; limit: number },
) {
  const project = await requireProjectAccess(
    userId,
    projectCuid,
    "project.read",
  );
  const [rows, total] = await Promise.all([
    syncEventRepo.listByProjectAndTypesPaged(project.id, SYNC_EVENT_TYPES, {
      cursor: page.cursor,
      limit: page.limit + 1,
    }),
    syncEventRepo.countByProjectAndTypes(project.id, SYNC_EVENT_TYPES),
  ]);
  const shown = rows.slice(0, page.limit);
  return {
    total,
    nextCursor: rows.length > page.limit ? shown.at(-1)!.id : null,
    items: shown.map((row) => {
      const metadata = (row.metadata ?? {}) as Record<string, unknown>;
      return {
        id: row.id,
        type: row.type as (typeof SYNC_EVENT_TYPES)[number],
        createdAt: row.createdAt.toISOString(),
        dailyRows: Number(metadata.daily_rows ?? 0),
      };
    }),
  };
}

/** The reports every source has, because they read the archive. */
export const ARCHIVE_REPORT_KEYS = [
  "organic_summary",
  "landing_pages",
] as const;

export type ArchiveReportKey = (typeof ARCHIVE_REPORT_KEYS)[number];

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
  const project = await requireProjectAccess(
    userId,
    projectCuid,
    "project.read",
  );
  const property = await analyticsSourceRepo.findByProjectIdWithConnection(
    project.id,
  );
  if (!property) {
    throw new ServiceError(409, "Analytics is not connected", {
      code: "analytics_not_connected",
    });
  }
  const fetchedAt = property.lastSyncAt?.toISOString() ?? null;
  const notes = noteCodes(property.lastSyncNotes);

  if (report === "organic_summary") {
    const [totals, series] = await Promise.all([
      analyticsDailyRepo.totalsInRange(
        property.id,
        params.startDate,
        params.endDate,
      ),
      analyticsDailyRepo.dailySeries(
        property.id,
        params.startDate,
        params.endDate,
      ),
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
      ...sourceFields(property.provider),
      summary: figuresOf(settleTotals(totals, property.provider, "day")),
    };
  }

  const { rows, total } = await analyticsDailyRepo.landingPageAggregates(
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
      activeUsers: row.activeUsers,
      engagementRate: engagementRate(row.engagedSessions, row.sessions),
      keyEvents: row.keyEvents,
      revenue: row.revenue,
    })),
    total,
    cached: false,
    fetchedAt,
    notes,
    ...sourceFields(property.provider),
  };
}

export function noteCodes(notes: AnalyticsSyncNotes | null): string[] {
  if (!notes) return [];
  return [
    ...(notes.sampled ? ["sampled"] : []),
    ...(notes.thresholded ? ["thresholded"] : []),
    ...(notes.otherRow ? ["other_row"] : []),
    ...(notes.segmentEmpty ? ["segment_empty"] : []),
  ];
}
