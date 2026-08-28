import * as onpageDailyRepo from "#server/repositories/onpage-daily.repo";
import { buildOnpageDailySnapshot } from "#server/services/pages/onpage-rollup";
import { requireOwnedProject } from "#server/services/projects/ownership";
import { withDbRetry } from "#server/utils/db-retry";
import { subtractDaysIso } from "#server/utils/date-window";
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
const toSummary = (row: OnpageDailyInsert): OnpageTrendSummary => {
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
 * The OnPage board's Verlauf series, straight out of `onpage_daily`.
 *
 * The series starts the day the rollup cron first ran — there is no backfill,
 * and the board says so rather than drawing a line back to zero for days
 * nobody measured.
 */
export async function getProjectOnpageTrend(
  userId: string,
  projectCuid: string,
  filters: ProjectPerformanceRequestFilters,
): Promise<OnpageTrendResult> {
  const project = await requireOwnedProject(userId, projectCuid);

  const earliest = subtractDaysIso(filters.endDate, MAX_LOOKBACK_DAYS);
  const startDate = filters.startDate < earliest ? earliest : filters.startDate;

  const rows = await withDbRetry(() =>
    onpageDailyRepo.listByDateRange(project.id, startDate, filters.endDate),
  );

  if (rows.length === 0) {
    // No rollup row yet — the nightly job has not run for this project since
    // the feature shipped. The board used to render every KPI as a hard 0
    // here, which is not "unknown", it is wrong: the pages, their status codes
    // and their sitemap membership are all in the database right now.
    //
    // So compute the same snapshot the rollup writes, live, for the window's
    // last day. The Verlauf series stays empty (there genuinely is no
    // history), and the first cron run takes over.
    //
    // ponytail: recomputed on every board load while the table is empty —
    // it is the rollup's own query set for a single project. If that ever
    // shows up in latency, cache it or write the row here.
    const snapshot = await withDbRetry(() =>
      buildOnpageDailySnapshot(project.id, filters.endDate),
    );

    return {
      trend: [],
      summary: toSummary(snapshot),
      deltas: {},
      measuredOn: filters.endDate,
    };
  }

  const latest = rows[rows.length - 1]!;
  const first = rows[0]!;
  const summary = toSummary(latest);
  const baseline = toSummary(first);

  // Delta across the window that was actually measured — first row to last —
  // rather than against a comparison window the rollup may not reach back to.
  const deltas = Object.fromEntries(
    (Object.keys(summary) as (keyof OnpageTrendSummary)[]).map((key) => {
      const now = summary[key];
      const before = baseline[key];
      return [
        key,
        typeof now === "number" && typeof before === "number"
          ? Math.round((now - before) * 10) / 10
          : null,
      ];
    }),
  ) as OnpageTrendResult["deltas"];

  return {
    trend: rows.map(toTrendPoint),
    summary,
    deltas,
    measuredOn: latest.validForDate,
  };
}
