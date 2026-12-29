import pLimit from "p-limit";

import * as gscDailyRepo from "#server/repositories/gsc-daily.repo";
import * as onpageDailyRepo from "#server/repositories/onpage-daily.repo";
import * as gscPropertyRepo from "#server/repositories/gsc-property.repo";
import * as pageRepo from "#server/repositories/page.repo";
import * as projectRepo from "#server/repositories/project.repo";
import * as teamRepo from "#server/repositories/team.repo";
import * as trackedCompetitorRepo from "#server/repositories/tracked-competitor.repo";
import * as trackedKeywordRepo from "#server/repositories/tracked-keyword.repo";
import * as userRepo from "#server/repositories/user.repo";
import {
  getProjectSyncStatuses,
  getProjectSyncStatusesForProperties,
} from "#server/services/projects/sync-status";
import { ownersWithAiVisibility } from "#server/services/settings/ai-visibility-gate";
import {
  listAnalyticsAccess,
  type AnalyticsAccess,
} from "#server/services/settings/analytics-gate";
import { resolveTeamScope } from "#server/services/teams/access";
import { isTeamsEnabled } from "#server/services/teams/gate";
import { subtractDaysIso } from "#server/utils/date-window";
import type { ProjectRole } from "~~/shared/utils/project-capabilities";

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
 * Max concurrent `gsc_daily` hypertable scans issued by `listProjectsForUser`.
 * Matches `REACH_QUERY_CONCURRENCY` in `overview-reach.ts`: keeping at most
 * two hypertable Append-scans in flight prevents transient Postgres
 * `53200 out_of_memory` failures under load while still overlapping the
 * third scan behind whichever of the first two finishes sooner.
 */
const GSC_DAILY_QUERY_CONCURRENCY = 2;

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

/** The start page card's window: 28 days, compared with the 28 before. */
export const CARD_WINDOW_DAYS = 28;

export type ProjectCardStats = {
  /** Clicks of the last 28 days, one entry per day, oldest first. */
  dailyClicks: number[];
  clicks28: number;
  /** Null when the 28 days before hold no data at all. */
  clicksPrevious28: number | null;
  keywords: number;
  pages: number;
  competitors: number;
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
  card: ProjectCardStats;
  /** Whether the analytics areas are drawn, and what they offer (RANKH-111). */
  analytics: AnalyticsAccess;
  /**
   * Whether the caller has the AI visibility area in this project
   * (`aiVisibility.access`, RANKH-110). False: every route of it answers 404.
   */
  aiVisibility: boolean;
  /**
   * The caller's role, the owner's name and the team, while `teams.enabled` is on. Null
   * while it is off: the list then answers as if project members did not exist.
   */
  team: ProjectTeamInfo | null;
};

export type ProjectTeamInfo = {
  role: ProjectRole;
  ownerName: string;
  /**
   * Tells two owners of the same name apart. Only a number within this one
   * answer: it says nothing about the account behind it.
   */
  ownerKey: string;
  /**
   * The team the project is in, when the caller owns or is a member of that
   * team. Null otherwise: someone invited to the project alone learns nothing
   * about its team.
   */
  team: { cuid: string; name: string } | null;
};

/**
 * Domain-level project list for a user: ownership-scoped project rows plus
 * their sync-status and 30-day GSC metrics, ready for an adapter to
 * serialize into whatever wire shape its endpoint or transport needs.
 */
export async function listProjectsForUser(
  userId: string,
  now: Date = new Date(),
  teamCuid?: string,
): Promise<ProjectListItem[]> {
  // Wave 1: optional team scope check + membership-scoped project list.
  const teamId = await resolveTeamScope(userId, teamCuid);
  const userProjects = await projectRepo.listForMember(userId, teamId);

  if (userProjects.length === 0) return [];

  const projectIds = userProjects.map((project) => project.id);
  const ownerIds = userProjects.map((project) => project.userId);
  const uniqueOwnerIds = [...new Set(ownerIds)];

  const today = now.toISOString().split("T")[0] as string;
  const sinceIsoDate = subtractDaysIso(today, METRICS_WINDOW_DAYS);
  const windowStart = subtractDaysIso(today, CARD_WINDOW_DAYS * 2 - 1);
  const currentStart = subtractDaysIso(today, CARD_WINDOW_DAYS - 1);
  const signalsSinceIsoDate = subtractDaysIso(today, SIGNALS_WINDOW_DAYS);

  // Wave 2: all non-hypertable projectIds/userId reads in parallel.
  const [
    propertyRows,
    keywordCounts,
    pageCounts,
    competitorCounts,
    signalRows,
    analyticsByProject,
    teamsEnabled,
    aiVisibilityOwners,
  ] = await Promise.all([
    gscPropertyRepo.findByProjectIds(projectIds),
    trackedKeywordRepo.countActiveGroupedByProject(projectIds),
    pageRepo.countGroupedByProject(projectIds),
    trackedCompetitorRepo.countGroupedByProject(projectIds),
    onpageDailyRepo.findLatestSignalsByProjectIds(
      projectIds,
      signalsSinceIsoDate,
    ),
    listAnalyticsAccess(userId, projectIds),
    isTeamsEnabled(),
    ownersWithAiVisibility(userId, ownerIds),
  ]);

  const propertyIds = propertyRows.map((row) => row.id);
  const limitGscDaily = pLimit(GSC_DAILY_QUERY_CONCURRENCY);

  // Wave 3: propertyIds-dependent + teamsEnabled-gated reads in parallel,
  // with the 3 gsc_daily hypertable scans capped at concurrency 2.
  const [
    syncStatuses,
    dailyProjectMetrics,
    dailyRows,
    ownTeamRows,
    ownerNameRows,
  ] = await Promise.all([
    getProjectSyncStatusesForProperties(projectIds, propertyRows, now, {
      runGscDaily: limitGscDaily,
    }),
    propertyIds.length > 0
      ? limitGscDaily(() =>
          gscDailyRepo.sumMetricsByPropertyIds(propertyIds, sinceIsoDate),
        )
      : Promise.resolve([]),
    propertyIds.length > 0
      ? limitGscDaily(() =>
          gscDailyRepo.sumByPropertyAndDate(propertyIds, windowStart, today),
        )
      : Promise.resolve([]),
    teamsEnabled ? teamRepo.listForUser(userId) : Promise.resolve([]),
    teamsEnabled
      ? userRepo.findNamesByIds(uniqueOwnerIds)
      : Promise.resolve([]),
  ]);

  const projectOfProperty = new Map(
    propertyRows.map((row) => [row.id, row.projectId]),
  );
  const clicksByProjectDate = new Map<number, Map<string, number>>();
  for (const row of dailyRows) {
    const projectId = projectOfProperty.get(row.projectGscPropertyId);
    if (projectId === undefined) continue;
    const days = clicksByProjectDate.get(projectId) ?? new Map();
    days.set(row.date, (days.get(row.date) ?? 0) + Number(row.clicks));
    clicksByProjectDate.set(projectId, days);
  }
  const countMap = (rows: Array<{ projectId: number; total: number }>) =>
    new Map(rows.map((row) => [row.projectId, row.total]));
  const keywordsByProject = countMap(keywordCounts);
  const pagesByProject = countMap(pageCounts);
  const competitorsByProject = countMap(competitorCounts);

  const cardOf = (projectId: number): ProjectCardStats => {
    const days = clicksByProjectDate.get(projectId) ?? new Map();
    const dailyClicks: number[] = [];
    for (let i = CARD_WINDOW_DAYS - 1; i >= 0; i--) {
      dailyClicks.push(days.get(subtractDaysIso(today, i)) ?? 0);
    }
    let previous = 0;
    let hasPrevious = false;
    for (const [date, clicks] of days) {
      if (date < currentStart) {
        previous += clicks;
        hasPrevious = true;
      }
    }
    return {
      dailyClicks,
      clicks28: dailyClicks.reduce((sum, clicks) => sum + clicks, 0),
      clicksPrevious28: hasPrevious ? previous : null,
      keywords: keywordsByProject.get(projectId) ?? 0,
      pages: pagesByProject.get(projectId) ?? 0,
      competitors: competitorsByProject.get(projectId) ?? 0,
    };
  };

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

  const ownTeams = new Map(
    ownTeamRows.map(({ team }) => [
      team.id,
      { cuid: team.cuid, name: team.name },
    ]),
  );
  const ownerNames = teamsEnabled
    ? new Map(ownerNameRows.map((row) => [row.id, row.name]))
    : null;
  const ownerKeys = new Map(
    uniqueOwnerIds.map((ownerId, index) => [ownerId, `owner-${index + 1}`]),
  );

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
      card: cardOf(project.id),
      analytics: analyticsByProject.get(project.id)!,
      aiVisibility: aiVisibilityOwners.has(project.userId),
      team: ownerNames && {
        role: project.role,
        ownerName: ownerNames.get(project.userId) ?? "",
        ownerKey: ownerKeys.get(project.userId)!,
        team:
          project.teamId === null
            ? null
            : (ownTeams.get(project.teamId) ?? null),
      },
    };
  });
}

export type ProjectPageItem = {
  cuid: string;
  name: string;
  rootUrl: string;
  syncStatus: string | null;
  /** The caller's role in the project: `owner`, `editor` or `viewer`. */
  role: "owner" | "editor" | "viewer";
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
 *
 * `onlyCuids` narrows the list to a selection (a limited API key); an empty
 * one lists nothing.
 */
export async function listProjectsPageForUser(
  userId: string,
  {
    limit,
    cursor,
    onlyCuids,
  }: {
    limit: number;
    cursor: number | null;
    onlyCuids?: readonly string[] | null;
  },
  now: Date = new Date(),
): Promise<ProjectPage> {
  const rows = await projectRepo.listForMemberAfterId(
    userId,
    cursor,
    limit + 1,
    onlyCuids,
  );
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
      role: project.role,
    })),
    nextCursor: rows.length > limit ? items[items.length - 1]!.id : null,
  };
}
