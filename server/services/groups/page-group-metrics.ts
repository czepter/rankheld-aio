import * as pageGroupRepo from "#server/repositories/page-group.repo";
import * as pageRepo from "#server/repositories/page.repo";
import type { ProjectPerformanceRequestFilters } from "#server/utils/project-performance-filters";
import {
  aggregateProjectPages,
  type DailyProjectPagePerformanceRow,
  type ProjectPageIdentity,
} from "#server/utils/project-pages";
import type { PageGroupMatchCandidate } from "~~/shared/utils/page-group-match";

/**
 * Read-side data access for the page-groups service, relocated from
 * server/utils/page-groups.ts (Task 4 of the sub-project 4 plan) with
 * database calls routed through server/repositories/page-group.repo.ts and
 * server/repositories/page.repo.ts. DTO/summary building lives in
 * page-group-presentation.ts (split out to stay under ~300 lines per file).
 *
 * `fetchPageGroupTrendRows` is not relocated here: it backs only GET
 * /page-groups/[groupId], which is out of this task's scope (no
 * characterization snapshot exists for it), so server/utils/page-groups.ts
 * keeps serving that endpoint until it moves.
 */

export type PageGroupRuleRecord = pageGroupRepo.PageGroupRuleRow;

export type PageGroupRecord = {
  id: number;
  cuid: string;
  name: string;
  rules: PageGroupRuleRecord[];
};

export type PageGroupPageMetricRow = PageGroupMatchCandidate & {
  clicks: number;
  impressions: number;
  ctr: number;
  position: number | null;
  change?: number | null;
};

/**
 * The recent (last 7 days) / previous (days 7-14) change-window boundaries.
 * Moved from the module-level `calculateTrendWindows()` closure in
 * server/utils/page-groups.ts, which derived `new Date()` directly — now
 * threaded through the single `now` clock passed down from the endpoint's
 * service call, per the service-layer convention (see
 * server/services/performance/overview.ts).
 */
function calculateTrendWindows(now: Date) {
  const sevenDaysAgo = new Date(now);
  sevenDaysAgo.setDate(now.getDate() - 7);

  const fourteenDaysAgo = new Date(now);
  fourteenDaysAgo.setDate(now.getDate() - 14);

  return {
    recentSince: sevenDaysAgo.toISOString().split("T")[0] as string,
    previousSince: fourteenDaysAgo.toISOString().split("T")[0] as string,
  };
}

/** Load a single page group (by cuid, scoped to the project) with its rules. */
export async function loadPageGroupByCuid(
  projectId: number,
  cuid: string,
): Promise<PageGroupRecord | null> {
  const group = await pageGroupRepo.findGroupByProjectAndCuid(projectId, cuid);
  if (!group) return null;

  const rules = await pageGroupRepo.listRulesByGroupId(group.id);

  return {
    id: group.id,
    cuid: group.cuid,
    name: group.name,
    rules,
  };
}

export async function fetchCanonicalPageGroupMetricRows(args: {
  projectId: number;
  filters: ProjectPerformanceRequestFilters;
  now?: Date;
}): Promise<PageGroupPageMetricRow[]> {
  const { projectId, filters, now = new Date() } = args;

  const [propertyIds, pageIdentityRows] = await Promise.all([
    pageGroupRepo.listProjectGscPropertyIds(projectId),
    pageRepo.listByProjectId(projectId),
  ]);
  const pageIdentities: ProjectPageIdentity[] = pageIdentityRows.map((page) => ({
    id: page.id,
    cuid: page.cuid,
    url: page.url,
    title: page.title,
    canonicalUrl: page.canonicalUrl,
    statusCode: page.statusCode,
  }));

  if (propertyIds.length === 0) return [];

  const { recentSince, previousSince } = calculateTrendWindows(now);
  const rows = await pageGroupRepo.canonicalPageMetricRows(
    propertyIds,
    filters.country,
    filters.startDate,
    filters.endDate,
    recentSince,
    previousSince,
  );

  return aggregateProjectPages(
    rows as DailyProjectPagePerformanceRow[],
    pageIdentities,
  ).map((page) => ({ ...page, change: 0 }));
}
