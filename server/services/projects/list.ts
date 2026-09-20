import * as gscDailyRepo from "#server/repositories/gsc-daily.repo";
import * as onpageDailyRepo from "#server/repositories/onpage-daily.repo";
import * as gscPropertyRepo from "#server/repositories/gsc-property.repo";
import * as projectRepo from "#server/repositories/project.repo";
import { getProjectSyncStatuses } from "#server/services/projects/sync-status";
import { subtractDaysIso } from "#server/utils/date-window";

/**
 * How far back the list page's clicks/impressions/avgCtr/avgPosition
 * aggregation looks. List-page-specific (unrelated to the sync-status
 * freshness lookback), but bounded for the same reason: `gsc_daily` is a
 * TimescaleDB hypertable chunked by `date`, and an unbounded scan
 * transiently fails with `53200 out_of_memory`.
 */
const METRICS_WINDOW_DAYS = 30;

/**
 * How far back to look for a project's most recent OnPage rollup row. A
 * project not crawled within the window reports no signals rather than a
 * stale count presented as current.
 */
const SIGNALS_WINDOW_DAYS = 30;

/**
 * What needs attention on this property, from the newest `onpage_daily`
 * rollup. Counting live rows per project instead would mean three more
 * aggregate queries on a list that loads on every page; the rollup already
 * holds these numbers.
 *
 * Deliberately not here: keywords without SERP tracking. That is the
 * complement of GSC queries against tracked keywords, which no rollup holds
 * and which would cost a cross-domain join per project.
 */
export type ProjectSignals = {
  /** 4xx and 5xx together: a page that does not answer is one problem. */
  httpErrors: number;
  /** Measured pages that are not rated "good". */
  cwvPoor: number;
  /** Live pages missing from every sitemap. */
  sitemapMissing: number;
  /** The rollup day these came from. */
  asOf: string;
};

export type ProjectListItem = {
  cuid: string;
  name: string;
  rootUrl: string;
  createdAt: Date;
  /**
   * `clicks`/`impressions` are frozen at their pre-existing wire shape:
   * a string when the project has any `gsc_daily` rows in the window
   * (Postgres `SUM()` → bigint → postgres-js string), numeric `0`
   * otherwise. Do NOT normalize — see gsc-daily.repo.ts.
   */
  clicks: number | string;
  impressions: number | string;
  avgCtr: number;
  avgPosition: number;
  latestSyncAt: Date | null;
  signals: ProjectSignals | null;
};

/**
 * Domain-level project list for a user: ownership-scoped project rows plus
 * their sync-status and 30-day GSC metrics, ready for an adapter to
 * serialize into whatever wire shape its endpoint or transport needs.
 */
export async function listProjectsForUser(
  userId: string,
  now: Date = new Date(),
): Promise<ProjectListItem[]> {
  const userProjects = await projectRepo.listByUser(userId);

  if (userProjects.length === 0) return [];

  const projectIds = userProjects.map((project) => project.id);

  const syncStatuses = await getProjectSyncStatuses(projectIds, now);

  const propertyRows = await gscPropertyRepo.findByProjectIds(projectIds);
  const propertyIds = propertyRows.map((row) => row.id);

  const today = now.toISOString().split("T")[0] as string;
  const sinceIsoDate = subtractDaysIso(today, METRICS_WINDOW_DAYS);

  const dailyProjectMetrics = await gscDailyRepo.sumMetricsByPropertyIds(
    propertyIds,
    sinceIsoDate,
  );

  const signalRows = await onpageDailyRepo.findLatestSignalsByProjectIds(
    projectIds,
    subtractDaysIso(today, SIGNALS_WINDOW_DAYS),
  );

  const signalsByProject = new Map(
    signalRows.map((row) => [
      row.projectId,
      {
        httpErrors: row.http4xx + row.http5xx,
        cwvPoor: Math.max(row.cwvTotal - row.cwvGood, 0),
        sitemapMissing: row.sitemapMissing,
        asOf: row.validForDate,
      },
    ]),
  );

  const metricsByProject = new Map<
    number,
    {
      clicks: number;
      impressions: number;
      positionTotal: number;
      positionCount: number;
    }
  >();

  for (const row of dailyProjectMetrics) {
    metricsByProject.set(row.projectId, {
      clicks: row.clicks,
      impressions: row.impressions,
      positionTotal: row.positionTotal || 0,
      positionCount: row.positionCount || 0,
    });
  }

  return userProjects.map((project) => {
    const metrics = metricsByProject.get(project.id);
    // Both are numbers now (see sumMetricsByPropertyIds): the repository
    // normalizes the driver's bigint-as-string. The `Number(...)` coercions
    // that used to be here existed only to survive that.
    const clicks = metrics?.clicks ?? 0;
    const impressions = metrics?.impressions ?? 0;
    const avgCtr = impressions > 0 ? (clicks / impressions) * 100 : 0;
    const avgPosition =
      metrics && metrics.positionCount > 0
        ? metrics.positionTotal / metrics.positionCount
        : 0;

    return {
      cuid: project.cuid,
      name: project.name,
      rootUrl: project.rootUrl,
      createdAt: project.createdAt,
      clicks,
      impressions,
      avgCtr: Math.round(avgCtr * 100) / 100,
      avgPosition: Math.round(avgPosition * 100) / 100,
      latestSyncAt: syncStatuses.get(project.id)?.latestSyncAt ?? null,
      signals: signalsByProject.get(project.id) ?? null,
    };
  });
}

export type ProjectPageItem = {
  cuid: string;
  name: string;
  rootUrl: string;
  syncStatus: string | null;
};

export type ProjectPage = {
  items: ProjectPageItem[];
  /** Id of the last item on this page, or `null` when there is no next page. */
  nextCursor: number | null;
};

/**
 * Keyset-paginated project list for a user (ascending id), each item's
 * sync-status attached. This is the domain-level shape for MCP-style tools;
 * an adapter maps it into whatever wire shape its transport needs.
 */
export async function listProjectsPageForUser(
  userId: string,
  { limit, cursor }: { limit: number; cursor: number | null },
  now: Date = new Date(),
): Promise<ProjectPage> {
  const rows = await projectRepo.listByUserAfterId(userId, cursor, limit + 1);
  const items = rows.slice(0, limit);

  const syncStatuses = await getProjectSyncStatuses(
    items.map((project) => project.id),
    now,
  );

  return {
    items: items.map((project) => ({
      cuid: project.cuid,
      name: project.name,
      rootUrl: project.rootUrl,
      syncStatus: syncStatuses.get(project.id)?.syncStatus ?? null,
    })),
    nextCursor: rows.length > limit ? items[items.length - 1]!.id : null,
  };
}
