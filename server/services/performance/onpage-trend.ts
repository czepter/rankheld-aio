import * as cwvRunRepo from "#server/repositories/cwv-run.repo";
import * as onpageDailyRepo from "#server/repositories/onpage-daily.repo";
import {
  buildCwvP75Series,
  CWV_STALE_AFTER_DAYS,
  type CwvP75Point,
} from "#server/services/cwv/p75-series";
import { buildOnpageDailySnapshot } from "#server/services/pages/onpage-rollup";
import { requireProjectAccess } from "#server/services/projects/access";
import type { Actor } from "#server/services/context";
import { withDbRetry } from "#server/utils/db-retry";
import { addDaysIso, subtractDaysIso } from "#server/utils/date-window";
import type { ProjectPerformanceRequestFilters } from "#server/utils/project-performance-filters";
import type {
  OnpageDailyInsert,
  OnpageDailyRow,
} from "#server/repositories/onpage-daily.repo";
import type { PerformanceTrendPoint } from "~~/shared/utils/project-performance-chart";

const MAX_LOOKBACK_DAYS = 90;

export type OnpageTrendSummary = {
  pagesLive: number;
  pagesPending: number;
  pagesUnreachable: number;
  http2xx: number;
  http3xx: number;
  http4xx: number;
  http5xx: number;
  httpUnknown: number;
  httpErrors: number;
  /** null when no page has a CWV measurement — not 0, which would read as "nothing is good". */
  cwvGoodPct: number | null;
  cwvMeasured: number;
  /** p75 across each page's newest run; null without a fresh reading. */
  lcpP75: number | null;
  inpP75: number | null;
  clsP75: number | null;
  sitemapCovered: number;
  sitemapMissing: number;
  sitemapOrphaned: number;
  sitemapCoveragePct: number | null;
};

export type OnpageTrendResult = {
  trend: PerformanceTrendPoint[];
  /** null until the first rollup row exists for this project. */
  summary: OnpageTrendSummary | null;
  deltas: Partial<Record<keyof OnpageTrendSummary, number | null>>;
  /** The day the newest row in the window was calculated for. */
  measuredOn: string | null;
};

const share = (part: number, total: number) =>
  total > 0 ? Math.round((part / total) * 1000) / 10 : null;

/**
 * Takes the insert shape, not the row shape, so a stored row and a snapshot
 * computed on the fly (see the empty-table branch below) go through the exact
 * same reduction. Every counter is `NOT NULL DEFAULT 0` in the table, so the
 * `?? 0`s only cover the insert type's optionality.
 */
const toSummary = (
  row: OnpageDailyInsert,
  cwv: CwvP75Point | undefined,
): OnpageTrendSummary => {
  const http4xx = row.http4xx ?? 0;
  const http5xx = row.http5xx ?? 0;
  const sitemapCovered = row.sitemapCovered ?? 0;
  const sitemapMissing = row.sitemapMissing ?? 0;

  return {
    pagesLive: row.pagesLive ?? 0,
    pagesPending: row.pagesPending ?? 0,
    pagesUnreachable: row.pagesUnreachable ?? 0,
    http2xx: row.http2xx ?? 0,
    http3xx: row.http3xx ?? 0,
    http4xx,
    http5xx,
    httpUnknown: row.httpUnknown ?? 0,
    httpErrors: http4xx + http5xx,
    cwvGoodPct: share(row.cwvGood ?? 0, row.cwvTotal ?? 0),
    cwvMeasured: row.cwvTotal ?? 0,
    lcpP75: cwv?.lcpP75 ?? null,
    inpP75: cwv?.inpP75 ?? null,
    clsP75: cwv?.clsP75 ?? null,
    sitemapCovered,
    sitemapMissing,
    sitemapOrphaned: row.sitemapOrphaned ?? 0,
    sitemapCoveragePct: share(sitemapCovered, sitemapCovered + sitemapMissing),
  };
};

const toTrendPoint = (row: OnpageDailyRow): PerformanceTrendPoint => ({
  date: row.validForDate,
  pagesLive: row.pagesLive,
  pagesPending: row.pagesPending,
  pagesUnreachable: row.pagesUnreachable,
  http2xx: row.http2xx,
  http3xx: row.http3xx,
  http4xx: row.http4xx,
  http5xx: row.http5xx,
  httpUnknown: row.httpUnknown,
  httpErrors: row.http4xx + row.http5xx,
  cwvGoodPct: share(row.cwvGood, row.cwvTotal) ?? undefined,
  sitemapCoveragePct:
    share(row.sitemapCovered, row.sitemapCovered + row.sitemapMissing) ??
    undefined,
});

/**
 * The vitals come straight from `cwv_runs`, which keeps every run, so their
 * line reaches back before the rollup started. Days only one source measured
 * carry only that source's fields.
 */
const mergeTrend = (
  rows: OnpageDailyRow[],
  cwv: CwvP75Point[],
): PerformanceTrendPoint[] => {
  const byDate = new Map<string, PerformanceTrendPoint>();
  for (const row of rows) byDate.set(row.validForDate, toTrendPoint(row));
  for (const point of cwv) {
    byDate.set(point.date, { ...byDate.get(point.date), ...point });
  }
  return [...byDate.values()].sort((a, b) => a.date.localeCompare(b.date));
};

// CLS lives in hundredths and LCP in tenths of a second; the default 0.1
// rounding would flatten every real CLS change to 0.
const DELTA_PRECISION: Partial<Record<keyof OnpageTrendSummary, number>> = {
  lcpP75: 100,
  clsP75: 1000,
};

/**
 * The OnPage board's Verlauf series, straight out of `onpage_daily`.
 *
 * The series starts the day the rollup cron first ran — there is no backfill,
 * and the board says so rather than drawing a line back to zero for days
 * nobody measured.
 */
export async function getProjectOnpageTrend(
  actor: Actor,
  projectCuid: string,
  filters: ProjectPerformanceRequestFilters,
): Promise<OnpageTrendResult> {
  const project = await requireProjectAccess(
    actor,
    projectCuid,
    "project.read",
  );

  const earliest = subtractDaysIso(filters.endDate, MAX_LOOKBACK_DAYS);
  const startDate = filters.startDate < earliest ? earliest : filters.startDate;

  const [rows, vitals] = await Promise.all([
    withDbRetry(() =>
      onpageDailyRepo.listByDateRange(project.id, startDate, filters.endDate),
    ),
    withDbRetry(() =>
      cwvRunRepo.listVitalsByProjectInRange(
        project.id,
        new Date(
          `${subtractDaysIso(startDate, CWV_STALE_AFTER_DAYS)}T00:00:00.000Z`,
        ),
        new Date(`${addDaysIso(filters.endDate, 1)}T00:00:00.000Z`),
      ),
    ),
  ]);

  const cwvSeries = buildCwvP75Series(vitals, startDate, filters.endDate);

  if (rows.length === 0) {
    // No rollup row yet — the nightly job has not run for this project since
    // the feature shipped. The board used to render every KPI as a hard 0
    // here, which is not "unknown", it is wrong: the pages, their status codes
    // and their sitemap membership are all in the database right now.
    //
    // So compute the same snapshot the rollup writes, live, for the window's
    // last day. Only the vitals have history here (cwv_runs keeps every run),
    // and the first cron run takes over the rest.
    //
    // ponytail: recomputed on every board load while the table is empty —
    // it is the rollup's own query set for a single project. If that ever
    // shows up in latency, cache it or write the row here.
    const snapshot = await withDbRetry(() =>
      buildOnpageDailySnapshot(project.id, filters.endDate),
    );

    return {
      trend: mergeTrend([], cwvSeries),
      summary: toSummary(snapshot, cwvSeries.at(-1)),
      deltas: {},
      measuredOn: filters.endDate,
    };
  }

  const latest = rows[rows.length - 1]!;
  const first = rows[0]!;
  const summary = toSummary(latest, cwvSeries.at(-1));
  const baseline = toSummary(first, cwvSeries[0]);

  // Delta across the window that was actually measured — first row to last —
  // rather than against a comparison window the rollup may not reach back to.
  const deltas = Object.fromEntries(
    (Object.keys(summary) as (keyof OnpageTrendSummary)[]).map((key) => {
      const now = summary[key];
      const before = baseline[key];
      const precision = DELTA_PRECISION[key] ?? 10;
      return [
        key,
        typeof now === "number" && typeof before === "number"
          ? Math.round((now - before) * precision) / precision
          : null,
      ];
    }),
  ) as OnpageTrendResult["deltas"];

  return {
    trend: mergeTrend(rows, cwvSeries),
    summary,
    deltas,
    measuredOn: latest.validForDate,
  };
}
