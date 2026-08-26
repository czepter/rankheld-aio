import * as onpageDailyRepo from "#server/repositories/onpage-daily.repo";
import { requireOwnedProject } from "#server/services/projects/ownership";
import { withDbRetry } from "#server/utils/db-retry";
import { subtractDaysIso } from "#server/utils/date-window";
import type { ProjectPerformanceRequestFilters } from "#server/utils/project-performance-filters";
import type { OnpageDailyRow } from "#server/repositories/onpage-daily.repo";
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

const toSummary = (row: OnpageDailyRow): OnpageTrendSummary => ({
  pagesLive: row.pagesLive,
  pagesPending: row.pagesPending,
  pagesUnreachable: row.pagesUnreachable,
  http2xx: row.http2xx,
  http3xx: row.http3xx,
  http4xx: row.http4xx,
  http5xx: row.http5xx,
  httpUnknown: row.httpUnknown,
  httpErrors: row.http4xx + row.http5xx,
  cwvGoodPct: share(row.cwvGood, row.cwvTotal),
  cwvMeasured: row.cwvTotal,
  sitemapCovered: row.sitemapCovered,
  sitemapMissing: row.sitemapMissing,
  sitemapOrphaned: row.sitemapOrphaned,
  sitemapCoveragePct: share(
    row.sitemapCovered,
    row.sitemapCovered + row.sitemapMissing,
  ),
});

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
    return { trend: [], summary: null, deltas: {}, measuredOn: null };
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
