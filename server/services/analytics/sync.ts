import * as analyticsDailyRepo from "#server/repositories/analytics-daily.repo";
import * as analyticsSourceRepo from "#server/repositories/analytics-source.repo";
import * as pageRepo from "#server/repositories/page.repo";
import { componentLogger } from "#server/infra/logger";
import {
  createLandingPageMatcher,
  landingPageKey,
} from "~~/shared/utils/analytics-url-match";
import {
  EMPTY_ANALYTICS_SYNC_NOTES,
  sumNullable,
  type AnalyticsSyncNotes,
} from "~~/shared/utils/analytics-metrics";

import { GA_INCREMENTAL_DAYS } from "./ga-fields";
import type {
  AnalyticsCounts,
  AnalyticsProvider,
  AnalyticsSyncWindow,
} from "./providers/types";

const log = componentLogger("gaSync");

export type SyncedSource = {
  id: number;
  projectId: number;
  siteId: string;
  backfillMonths: number;
  /** IANA zone of the property; "today" is the day in this zone. */
  timeZone?: string | null;
  /** The last successful run, which an incremental run goes on from. */
  lastSyncAt?: Date | null;
};

export type { AnalyticsSyncWindow };

const DAY_MS = 86_400_000;

export function isoDay(date: Date): string {
  return date.toISOString().slice(0, 10);
}

function addDays(day: string, days: number): string {
  return isoDay(new Date(Date.parse(`${day}T00:00:00Z`) + days * DAY_MS));
}

/**
 * The calendar day of `now` in the property's time zone. Google reports days
 * in that zone, so "today" in UTC can be a day ahead of (or behind) the newest
 * day the property has. Falls back to UTC for a missing or unknown zone.
 */
export function todayInZone(now: Date, timeZone?: string | null): string {
  if (timeZone) {
    try {
      return new Intl.DateTimeFormat("en-CA", {
        timeZone,
        year: "numeric",
        month: "2-digit",
        day: "2-digit",
      }).format(now);
    } catch {
      // Unknown zone: UTC below.
    }
  }
  return isoDay(now);
}

/**
 * The shortest window an incremental run refetches: the last four days
 * including today. Analytics numbers for recent days still change, so they are fetched again
 * on every run and the stored values are replaced.
 */
export function incrementalWindow(
  now: Date,
  timeZone?: string | null,
): AnalyticsSyncWindow {
  const to = todayInZone(now, timeZone);
  return { from: addDays(to, -(GA_INCREMENTAL_DAYS - 1)), to };
}

/** The days `from` to `to`, one window per calendar month, oldest first. */
function monthWindows(from: string, to: string): AnalyticsSyncWindow[] {
  const windows: AnalyticsSyncWindow[] = [];
  let start = from;
  while (start <= to) {
    const [y, m] = start.split("-").map(Number) as [number, number];
    const lastOfMonth = isoDay(new Date(Date.UTC(y, m, 0)));
    const end = lastOfMonth < to ? lastOfMonth : to;
    windows.push({ from: start, to: end });
    start = addDays(end, 1);
  }
  return windows;
}

/** Calendar-month windows from `backfillMonths` back to today, oldest first. */
export function backfillWindows(
  now: Date,
  backfillMonths: number,
  timeZone?: string | null,
): AnalyticsSyncWindow[] {
  const today = todayInZone(now, timeZone);
  const [year, month, day] = today.split("-").map(Number) as [
    number,
    number,
    number,
  ];
  const start = new Date(Date.UTC(year, month - 1 - backfillMonths, day));
  // `31 March - 1 month` rolls into March of the same year in JS; clamp to the
  // last day of the intended month so a window never starts after its month.
  const expectedMonth = (((month - 1 - backfillMonths) % 12) + 12) % 12;
  if (start.getUTCMonth() !== expectedMonth) {
    start.setUTCDate(0);
  }

  return monthWindows(isoDay(start), today);
}

/**
 * Everything an incremental run fetches: every day back to three days before
 * the day of the last successful run, and at least the last four days. A
 * nightly run so fetches five days; after an outage it reaches further back,
 * never further than the backfill.
 */
export function incrementalWindows(
  now: Date,
  source: Pick<SyncedSource, "timeZone" | "lastSyncAt" | "backfillMonths">,
): AnalyticsSyncWindow[] {
  const { timeZone, lastSyncAt, backfillMonths } = source;
  const { from, to } = incrementalWindow(now, timeZone);
  if (!lastSyncAt) return monthWindows(from, to);

  const resume = addDays(
    todayInZone(lastSyncAt, timeZone),
    -(GA_INCREMENTAL_DAYS - 1),
  );
  if (resume >= from) return monthWindows(from, to);

  const oldest = backfillWindows(now, backfillMonths, timeZone)[0]!.from;
  return monthWindows(resume > oldest ? resume : oldest, to);
}

/**
 * Drops the windows an earlier run already stored, so a failed backfill resumes
 * where it stopped and a reconnect fetches only the missing months. Months
 * strictly between the first and the last stored month are taken as complete
 * (a backfill runs oldest to newest); the month of the last stored day is
 * fetched again because it may be partial, and so is everything after it.
 */
export function windowsToFetch(
  windows: AnalyticsSyncWindow[],
  stored: { first: string; last: string } | null,
): AnalyticsSyncWindow[] {
  if (!stored) return windows;
  const firstMonthStart = `${stored.first.slice(0, 7)}-01`;
  const lastMonthStart = `${stored.last.slice(0, 7)}-01`;
  return windows.filter(
    (window) => !(window.to < lastMonthStart && window.from >= firstMonthStart),
  );
}

function addNotes(notes: AnalyticsSyncNotes, more: AnalyticsSyncNotes) {
  notes.sampled ||= more.sampled;
  notes.thresholded ||= more.thresholded;
  notes.otherRow ||= more.otherRow;
  if (more.segmentEmpty) notes.segmentEmpty = true;
}

/** Path without query string and fragment; case is kept in the archive. */
function storedPath(path: string): string {
  return path.split("#")[0]!.split("?")[0]!;
}

/**
 * Fetches both levels for one window and replaces what is stored for it. A row
 * that the source no longer returns for a refetched day (withheld since) is
 * removed, so a window always shows what the source answered last.
 */
export async function syncWindow(args: {
  property: SyncedSource;
  provider: AnalyticsProvider;
  window: AnalyticsSyncWindow;
  matchPage: (host: string, path: string) => number | null;
  runAt: Date;
  notes: AnalyticsSyncNotes;
  probeEmptySegment?: boolean;
}): Promise<{ dailyRows: number; landingPageRows: number }> {
  const { property, provider, window, matchPage, runAt, notes } = args;
  const site = {
    siteId: property.siteId,
    timeZone: property.timeZone ?? null,
  };

  const daily = await provider.fetchDaily(site, window, {
    probeEmptySegment: args.probeEmptySegment,
  });
  addNotes(notes, daily.notes);
  const fetched = await provider.fetchLandingPages(site, window);
  addNotes(notes, fetched.notes);

  // Two source rows can differ only in a query string: sum them under one key.
  const landing = new Map<
    string,
    AnalyticsCounts & { date: string; host: string; landingPath: string }
  >();
  for (const row of fetched.rows) {
    const landingPath = storedPath(row.landingPath);
    const key = `${row.date}\u0000${row.host}\u0000${landingPath}`;
    const known = landing.get(key);
    if (known) {
      known.sessions += row.sessions;
      known.activeUsers += row.activeUsers;
      known.engagedSessions = sumNullable(
        known.engagedSessions,
        row.engagedSessions,
      );
      known.keyEvents = sumNullable(known.keyEvents, row.keyEvents);
      known.revenue = sumNullable(known.revenue, row.revenue);
    } else {
      landing.set(key, { ...row, landingPath });
    }
  }
  const landingRows = [...landing.values()].map((row) => ({
    ...row,
    pageId: matchPage(row.host, row.landingPath),
  }));

  await analyticsDailyRepo.upsertDailyRows(property.id, daily.rows, runAt);
  await analyticsDailyRepo.upsertLandingPageRows(
    property.id,
    landingRows,
    runAt,
  );
  await analyticsDailyRepo.deleteStaleDailyRows(
    property.id,
    window.from,
    window.to,
    runAt,
  );
  await analyticsDailyRepo.deleteStaleLandingPageRows(
    property.id,
    window.from,
    window.to,
    runAt,
  );

  return { dailyRows: daily.rows.length, landingPageRows: landingRows.length };
}

async function loadMatcher(projectId: number) {
  const pages = await pageRepo.listByProjectId(projectId);
  return createLandingPageMatcher(pages.map((p) => ({ id: p.id, url: p.url })));
}

export type AnalyticsSyncResult = {
  windows: number;
  dailyRows: number;
  landingPageRows: number;
  notes: AnalyticsSyncNotes;
};

/** One backfill: month by month back to `backfillMonths`. */
export async function runBackfill(args: {
  property: SyncedSource;
  provider: AnalyticsProvider;
  now?: Date;
  /** Days already stored; their months are not fetched again. */
  stored?: { first: string; last: string } | null;
  onProgress?: (done: number, total: number) => Promise<void> | void;
}): Promise<AnalyticsSyncResult> {
  const now = args.now ?? new Date();
  const windows = windowsToFetch(
    backfillWindows(now, args.property.backfillMonths, args.property.timeZone),
    args.stored ?? null,
  );
  const matchPage = await loadMatcher(args.property.projectId);
  const notes = { ...EMPTY_ANALYTICS_SYNC_NOTES };
  let dailyRows = 0;
  let landingPageRows = 0;

  for (const [index, window] of windows.entries()) {
    const counts = await syncWindow({
      property: args.property,
      provider: args.provider,
      window,
      matchPage,
      runAt: new Date(),
      notes,
      // Asked until one window answers the question, and not at all when
      // organic days are stored already.
      probeEmptySegment: !args.stored && !dailyRows && !notes.segmentEmpty,
    });
    dailyRows += counts.dailyRows;
    landingPageRows += counts.landingPageRows;
    await args.onProgress?.(index + 1, windows.length);
  }

  // Organic days in any window show that the segment works.
  if (dailyRows > 0) delete notes.segmentEmpty;

  log.info(
    { analyticsSourceId: args.property.id, windows: windows.length },
    "analytics backfill finished",
  );
  return { windows: windows.length, dailyRows, landingPageRows, notes };
}

/** One incremental run: the recent days, and any missed ones, replaced. */
export async function runIncremental(args: {
  property: SyncedSource;
  provider: AnalyticsProvider;
  now?: Date;
}): Promise<AnalyticsSyncResult> {
  const now = args.now ?? new Date();
  const windows = incrementalWindows(now, args.property);
  const matchPage = await loadMatcher(args.property.projectId);
  const notes = { ...EMPTY_ANALYTICS_SYNC_NOTES };
  let dailyRows = 0;
  let landingPageRows = 0;
  for (const window of windows) {
    const counts = await syncWindow({
      property: args.property,
      provider: args.provider,
      window,
      matchPage,
      runAt: new Date(),
      notes,
    });
    dailyRows += counts.dailyRows;
    landingPageRows += counts.landingPageRows;
  }
  return { windows: windows.length, dailyRows, landingPageRows, notes };
}

/**
 * Sets `page_id` on landing page rows that had no match when they were
 * written, after pages were discovered. Returns how many landing pages matched
 * now.
 */
export async function rematchLandingPages(projectId: number): Promise<number> {
  const property = await analyticsSourceRepo.findByProjectId(projectId);
  if (!property) return 0;

  const unmatched = await analyticsDailyRepo.distinctUnmatchedLandings(
    property.id,
  );
  if (unmatched.length === 0) return 0;

  const matchPage = await loadMatcher(projectId);
  const assignments: Array<{
    host: string;
    landingPath: string;
    pageId: number;
  }> = [];
  for (const row of unmatched) {
    if (landingPageKey(row.host, row.landingPath) === null) continue;
    const pageId = matchPage(row.host, row.landingPath);
    if (pageId !== null) assignments.push({ ...row, pageId });
  }
  await analyticsDailyRepo.assignPageIds(property.id, assignments);
  return assignments.length;
}
