import * as gaDailyRepo from "#server/repositories/ga-daily.repo";
import * as gaPropertyRepo from "#server/repositories/ga-property.repo";
import * as pageRepo from "#server/repositories/page.repo";
import { componentLogger } from "#server/infra/logger";
import {
  createLandingPageMatcher,
  landingPageKey,
} from "~~/shared/utils/analytics-url-match";
import {
  EMPTY_GA_SYNC_NOTES,
  type GaSyncNotes,
} from "~~/shared/utils/analytics-metrics";

import {
  GA_ARCHIVE_METRICS,
  GA_DIMENSIONS,
  GA_INCREMENTAL_DAYS,
  GA_SYNC_PAGE_SIZE,
  gaDateToIso,
  organicChannelFilter,
  type GaRunReportRequest,
} from "./ga-fields";
import type { GaReportResponse, GaTransport } from "./ga-transport";

const log = componentLogger("gaSync");

export type GaSyncProperty = {
  id: number;
  projectId: number;
  propertyId: string;
  backfillMonths: number;
  /** IANA zone of the property; "today" is the day in this zone. */
  timeZone?: string | null;
};

export type GaSyncWindow = { from: string; to: string };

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
 * The window an incremental run refetches: the last four days including today.
 * Analytics numbers for recent days still change, so they are fetched again
 * on every run and the stored values are replaced.
 */
export function incrementalWindow(
  now: Date,
  timeZone?: string | null,
): GaSyncWindow {
  const to = todayInZone(now, timeZone);
  return { from: addDays(to, -(GA_INCREMENTAL_DAYS - 1)), to };
}

/** Calendar-month windows from `backfillMonths` back to today, oldest first. */
export function backfillWindows(
  now: Date,
  backfillMonths: number,
  timeZone?: string | null,
): GaSyncWindow[] {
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

  const windows: GaSyncWindow[] = [];
  let from = isoDay(start);
  while (from <= today) {
    const [y, m] = from.split("-").map(Number) as [number, number];
    const lastOfMonth = isoDay(new Date(Date.UTC(y, m, 0)));
    const to = lastOfMonth < today ? lastOfMonth : today;
    windows.push({ from, to });
    from = addDays(to, 1);
  }
  return windows;
}

/**
 * Drops the windows an earlier run already stored, so a failed backfill resumes
 * where it stopped and a reconnect fetches only the missing months. Months
 * strictly between the first and the last stored month are taken as complete
 * (a backfill runs oldest to newest); the month of the last stored day is
 * fetched again because it may be partial, and so is everything after it.
 */
export function windowsToFetch(
  windows: GaSyncWindow[],
  stored: { first: string; last: string } | null,
): GaSyncWindow[] {
  if (!stored) return windows;
  const firstMonthStart = `${stored.first.slice(0, 7)}-01`;
  const lastMonthStart = `${stored.last.slice(0, 7)}-01`;
  return windows.filter(
    (window) => !(window.to < lastMonthStart && window.from >= firstMonthStart),
  );
}

export function dailyRequest(
  window: GaSyncWindow,
  offset: number,
): GaRunReportRequest {
  return {
    startDate: window.from,
    endDate: window.to,
    dimensions: [GA_DIMENSIONS.date],
    metrics: [...GA_ARCHIVE_METRICS],
    dimensionFilter: organicChannelFilter,
    orderBy: [{ dimension: GA_DIMENSIONS.date }],
    limit: GA_SYNC_PAGE_SIZE,
    offset,
  };
}

export function landingPageRequest(
  window: GaSyncWindow,
  offset: number,
): GaRunReportRequest {
  return {
    startDate: window.from,
    endDate: window.to,
    dimensions: [
      GA_DIMENSIONS.date,
      GA_DIMENSIONS.hostName,
      GA_DIMENSIONS.landingPage,
    ],
    metrics: [...GA_ARCHIVE_METRICS],
    dimensionFilter: organicChannelFilter,
    orderBy: [
      { dimension: GA_DIMENSIONS.date },
      { dimension: GA_DIMENSIONS.hostName },
      { dimension: GA_DIMENSIONS.landingPage },
    ],
    limit: GA_SYNC_PAGE_SIZE,
    offset,
  };
}

function mergeNotes(notes: GaSyncNotes, response: GaReportResponse) {
  notes.sampled ||= response.metadata.sampled;
  notes.thresholded ||= response.metadata.thresholded;
  notes.otherRow ||= response.metadata.otherRow;
}

/** All pages of one report; stops when the rows run out. */
async function fetchAllRows(
  transport: GaTransport,
  propertyId: string,
  build: (offset: number) => GaRunReportRequest,
  notes: GaSyncNotes,
) {
  const rows: GaReportResponse["rows"] = [];
  let offset = 0;
  for (;;) {
    const response = await transport.runReport(propertyId, build(offset));
    mergeNotes(notes, response);
    rows.push(...response.rows);
    offset += response.rows.length;
    if (response.rows.length < GA_SYNC_PAGE_SIZE || offset >= response.rowCount)
      break;
  }
  return rows;
}

type Counts = {
  sessions: number;
  activeUsers: number;
  engagedSessions: number;
  keyEvents: number;
  revenue: number;
};

function toCounts(metrics: number[]): Counts {
  return {
    sessions: Math.round(metrics[0] ?? 0),
    activeUsers: Math.round(metrics[1] ?? 0),
    engagedSessions: Math.round(metrics[2] ?? 0),
    keyEvents: Math.round(metrics[3] ?? 0),
    revenue: metrics[4] ?? 0,
  };
}

/** Path without query string and fragment; case is kept in the archive. */
function storedPath(path: string): string {
  return path.split("#")[0]!.split("?")[0]!;
}

/**
 * Fetches both levels for one window and replaces what is stored for it. A row
 * that Google no longer returns for a refetched day (withheld since) is
 * removed, so a window always shows what Google answered last.
 */
export async function syncGaWindow(args: {
  property: GaSyncProperty;
  transport: GaTransport;
  window: GaSyncWindow;
  matchPage: (host: string, path: string) => number | null;
  runAt: Date;
  notes: GaSyncNotes;
}): Promise<{ dailyRows: number; landingPageRows: number }> {
  const { property, transport, window, matchPage, runAt, notes } = args;

  const dailyResponse = await fetchAllRows(
    transport,
    property.propertyId,
    (offset) => dailyRequest(window, offset),
    notes,
  );
  const dailyRows = dailyResponse.map((row) => ({
    date: gaDateToIso(row.dimensions[0] ?? ""),
    ...toCounts(row.metrics),
  }));

  const landingResponse = await fetchAllRows(
    transport,
    property.propertyId,
    (offset) => landingPageRequest(window, offset),
    notes,
  );

  // Two Google rows can differ only in a query string: sum them under one key.
  const landing = new Map<
    string,
    Counts & { date: string; host: string; landingPath: string }
  >();
  for (const row of landingResponse) {
    const date = gaDateToIso(row.dimensions[0] ?? "");
    const host = (row.dimensions[1] ?? "").trim();
    const landingPath = storedPath(row.dimensions[2] ?? "");
    const key = `${date}\u0000${host}\u0000${landingPath}`;
    const counts = toCounts(row.metrics);
    const known = landing.get(key);
    if (known) {
      known.sessions += counts.sessions;
      known.activeUsers += counts.activeUsers;
      known.engagedSessions += counts.engagedSessions;
      known.keyEvents += counts.keyEvents;
      known.revenue += counts.revenue;
    } else {
      landing.set(key, { date, host, landingPath, ...counts });
    }
  }
  const landingRows = [...landing.values()].map((row) => ({
    ...row,
    pageId: matchPage(row.host, row.landingPath),
  }));

  await gaDailyRepo.upsertDailyRows(property.id, dailyRows, runAt);
  await gaDailyRepo.upsertLandingPageRows(property.id, landingRows, runAt);
  await gaDailyRepo.deleteStaleDailyRows(
    property.id,
    window.from,
    window.to,
    runAt,
  );
  await gaDailyRepo.deleteStaleLandingPageRows(
    property.id,
    window.from,
    window.to,
    runAt,
  );

  return { dailyRows: dailyRows.length, landingPageRows: landingRows.length };
}

async function loadMatcher(projectId: number) {
  const pages = await pageRepo.listByProjectId(projectId);
  return createLandingPageMatcher(pages.map((p) => ({ id: p.id, url: p.url })));
}

export type GaSyncResult = {
  windows: number;
  dailyRows: number;
  landingPageRows: number;
  notes: GaSyncNotes;
};

/** One backfill: month by month back to `backfillMonths`. */
export async function runGaBackfill(args: {
  property: GaSyncProperty;
  transport: GaTransport;
  now?: Date;
  /** Days already stored; their months are not fetched again. */
  stored?: { first: string; last: string } | null;
  onProgress?: (done: number, total: number) => Promise<void> | void;
}): Promise<GaSyncResult> {
  const now = args.now ?? new Date();
  const windows = windowsToFetch(
    backfillWindows(now, args.property.backfillMonths, args.property.timeZone),
    args.stored ?? null,
  );
  const matchPage = await loadMatcher(args.property.projectId);
  const notes = { ...EMPTY_GA_SYNC_NOTES };
  let dailyRows = 0;
  let landingPageRows = 0;

  for (const [index, window] of windows.entries()) {
    const counts = await syncGaWindow({
      property: args.property,
      transport: args.transport,
      window,
      matchPage,
      runAt: new Date(),
      notes,
    });
    dailyRows += counts.dailyRows;
    landingPageRows += counts.landingPageRows;
    await args.onProgress?.(index + 1, windows.length);
  }

  log.info(
    { projectGaPropertyId: args.property.id, windows: windows.length },
    "analytics backfill finished",
  );
  return { windows: windows.length, dailyRows, landingPageRows, notes };
}

/** One incremental run: the last four days, replaced. */
export async function runGaIncremental(args: {
  property: GaSyncProperty;
  transport: GaTransport;
  now?: Date;
}): Promise<GaSyncResult> {
  const now = args.now ?? new Date();
  const window = incrementalWindow(now, args.property.timeZone);
  const matchPage = await loadMatcher(args.property.projectId);
  const notes = { ...EMPTY_GA_SYNC_NOTES };
  const counts = await syncGaWindow({
    property: args.property,
    transport: args.transport,
    window,
    matchPage,
    runAt: new Date(),
    notes,
  });
  return { windows: 1, ...counts, notes };
}

/**
 * Sets `page_id` on landing page rows that had no match when they were
 * written, after pages were discovered. Returns how many landing pages matched
 * now.
 */
export async function rematchGaLandingPages(
  projectId: number,
): Promise<number> {
  const property = await gaPropertyRepo.findByProjectId(projectId);
  if (!property) return 0;

  const unmatched = await gaDailyRepo.distinctUnmatchedLandings(property.id);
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
  await gaDailyRepo.assignPageIds(property.id, assignments);
  return assignments.length;
}
