import * as pageGroupRepo from "#server/repositories/page-group.repo";
import * as pageRepo from "#server/repositories/page.repo";
import type { ProjectPerformanceRequestFilters } from "#server/utils/project-performance-filters";
import {
  aggregateProjectPages,
  createProjectPageCanonicalResolver,
  type DailyProjectPagePerformanceRow,
  type ProjectPageCanonicalResolver,
  type ProjectPageIdentity,
} from "#server/utils/project-pages";
import type { PageGroupTrendPoint } from "~~/shared/types/page-groups";
import type { PageGroupMatchCandidate } from "~~/shared/utils/page-group-match";

/**
 * Read-side data access for the page-groups service, relocated from
 * server/utils/page-groups.ts (Task 4 of the sub-project 4 plan, and — for
 * `loadPageGroupsWithRules` / `fetchPageGroupTrendRows` — the follow-up
 * migration that finished moving the remaining GET /page-groups/[groupId]
 * and GET /page-groups reads off server/utils/page-groups.ts) with database
 * calls routed through server/repositories/page-group.repo.ts and
 * server/repositories/page.repo.ts. DTO/summary building lives in
 * page-group-presentation.ts (split out to stay under ~300 lines per file).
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

export type PageGroupMetricsContext = {
  propertyIds: number[];
  pageIdentities: ProjectPageIdentity[];
  canonicalResolver?: ProjectPageCanonicalResolver;
};

/**
 * Loads the shared GSC property IDs, project page identities, and pre-indexed
 * canonical resolver once so callers executing multiple page-group metric and
 * trend reads avoid repeating `gsc_properties` lookups, full `pages` table
 * dumps, and O(N) URL resolver construction. Short-circuits before reading
 * `pages` when the project has no GSC properties.
 */
export async function loadPageGroupMetricsContext(
  projectId: number,
): Promise<PageGroupMetricsContext> {
  const propertyIds = await pageGroupRepo.listProjectGscPropertyIds(projectId);
  if (propertyIds.length === 0) {
    return { propertyIds: [], pageIdentities: [] };
  }

  const pageIdentityRows = await pageRepo.listByProjectId(projectId);
  const pageIdentities: ProjectPageIdentity[] = pageIdentityRows.map(
    (page) => ({
      id: page.id,
      cuid: page.cuid,
      url: page.url,
      title: page.title,
      canonicalUrl: page.canonicalUrl,
      statusCode: page.statusCode,
    }),
  );

  return {
    propertyIds,
    pageIdentities,
    canonicalResolver: createProjectPageCanonicalResolver(pageIdentities),
  };
}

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

/** Load every page group for a project together with its rules. */
export async function loadPageGroupsWithRules(
  projectId: number,
): Promise<PageGroupRecord[]> {
  const groupRows = await pageGroupRepo.listGroupsByProject(projectId);
  if (groupRows.length === 0) return [];

  const ruleRows = await pageGroupRepo.listRulesByGroupIds(
    groupRows.map((group) => group.id),
  );

  const rulesByGroup = new Map<number, PageGroupRuleRecord[]>();
  for (const rule of ruleRows) {
    const list = rulesByGroup.get(rule.groupId) ?? [];
    list.push(rule);
    rulesByGroup.set(rule.groupId, list);
  }

  return groupRows.map((group) => ({
    id: group.id,
    cuid: group.cuid,
    name: group.name,
    rules: rulesByGroup.get(group.id) ?? [],
  }));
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
  preloaded?: PageGroupMetricsContext;
}): Promise<PageGroupPageMetricRow[]> {
  const { projectId, filters, now = new Date(), preloaded } = args;

  const {
    propertyIds,
    pageIdentities,
    canonicalResolver: preloadedResolver,
  } = preloaded ?? (await loadPageGroupMetricsContext(projectId));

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

  const pageIdentityById = new Map(
    pageIdentities.map((page) => [page.id, page]),
  );
  const pageIdentityByUrl = new Map(
    pageIdentities.map((page) => [page.url, page]),
  );
  const canonicalResolver =
    preloadedResolver ?? createProjectPageCanonicalResolver(pageIdentities);
  const trendBuckets = new Map<
    string,
    {
      recentWeightedPositionTotal: number;
      recentWeightTotal: number;
      previousWeightedPositionTotal: number;
      previousWeightTotal: number;
    }
  >();

  for (const row of rows) {
    const matchedIdentity =
      typeof row.pageId === "number"
        ? (pageIdentityById.get(row.pageId) ??
          pageIdentityByUrl.get(row.pageUrl))
        : pageIdentityByUrl.get(row.pageUrl);
    const canonicalIdentity = matchedIdentity
      ? canonicalResolver.resolveCanonical(matchedIdentity)
      : null;
    const trendKey = canonicalIdentity?.url ?? row.pageUrl;

    const existing = trendBuckets.get(trendKey) ?? {
      recentWeightedPositionTotal: 0,
      recentWeightTotal: 0,
      previousWeightedPositionTotal: 0,
      previousWeightTotal: 0,
    };

    existing.recentWeightedPositionTotal +=
      toNullableNumber(row.recentWeightedPositionTotal) ?? 0;
    existing.recentWeightTotal += toNullableNumber(row.recentWeightTotal) ?? 0;
    existing.previousWeightedPositionTotal +=
      toNullableNumber(row.previousWeightedPositionTotal) ?? 0;
    existing.previousWeightTotal +=
      toNullableNumber(row.previousWeightTotal) ?? 0;
    trendBuckets.set(trendKey, existing);
  }

  return aggregateProjectPages(
    rows as DailyProjectPagePerformanceRow[],
    pageIdentities,
  ).map((page) => {
    const bucket = trendBuckets.get(page.url);

    return {
      ...page,
      change: calculatePositionChange(
        bucket?.recentWeightedPositionTotal,
        bucket?.recentWeightTotal,
        bucket?.previousWeightedPositionTotal,
        bucket?.previousWeightTotal,
      ),
    };
  });
}

function calculatePosition(
  weightedTotal: number | null,
  weightTotal: number | null,
): number | null {
  if (weightedTotal === null) return null;
  if (weightTotal === null || weightTotal === 0) return null;
  return weightedTotal / weightTotal;
}

function calculatePositionChange(
  recentWeightedPositionTotal: unknown,
  recentWeightTotal: unknown,
  previousWeightedPositionTotal: unknown,
  previousWeightTotal: unknown,
): number | null {
  const recentPosition = calculatePosition(
    toNullableNumber(recentWeightedPositionTotal) ?? null,
    toNullableNumber(recentWeightTotal) ?? null,
  );
  const previousPosition = calculatePosition(
    toNullableNumber(previousWeightedPositionTotal) ?? null,
    toNullableNumber(previousWeightTotal) ?? null,
  );

  /* No data in one of the two windows is unknown, not "unchanged". */
  if (recentPosition === null || previousPosition === null) {
    return null;
  }

  return Math.round((previousPosition - recentPosition) * 10) / 10;
}

function toNumber(value: unknown): number {
  const number = Number(value ?? 0);
  return Number.isFinite(number) ? number : 0;
}

function toNullableNumber(value: unknown): number | undefined {
  if (value === null || value === undefined) return undefined;
  const number = Number(value);
  return Number.isFinite(number) ? number : undefined;
}

/**
 * Daily trend for a page group's matched pages. Relocated from
 * server/utils/page-groups.ts's `fetchPageGroupTrendRows`. Equivalent-URL
 * resolution (redirects/canonicalization) stays a service-layer concern —
 * done here, before `pageGroupRepo.pageTrendRowsByPages` (which only takes
 * the already-resolved id/URL sets) is invoked.
 */
export async function fetchPageGroupTrendRows(args: {
  projectId: number;
  filters: ProjectPerformanceRequestFilters;
  pages: readonly PageGroupPageMetricRow[];
  preloaded?: PageGroupMetricsContext;
}): Promise<PageGroupTrendPoint[]> {
  if (args.pages.length === 0) return [];

  const {
    propertyIds,
    pageIdentities,
    canonicalResolver: preloadedResolver,
  } = args.preloaded ?? (await loadPageGroupMetricsContext(args.projectId));
  if (propertyIds.length === 0) return [];

  const pageIdentityByCuid = new Map(
    pageIdentities.map((page) => [page.cuid, page]),
  );
  const canonicalResolver =
    preloadedResolver ?? createProjectPageCanonicalResolver(pageIdentities);
  const equivalentPages = args.pages.flatMap((page) => {
    const identity = pageIdentityByCuid.get(page.id);
    return identity ? canonicalResolver.resolveEquivalent(identity) : [];
  });
  const pageIds = [...new Set(equivalentPages.map((page) => page.id))];
  const pageUrls = [...new Set(equivalentPages.map((page) => page.url))];
  if (pageIds.length === 0 && pageUrls.length === 0) return [];

  const rows = await pageGroupRepo.pageTrendRowsByPages(
    propertyIds,
    args.filters.country,
    args.filters.startDate,
    args.filters.endDate,
    pageIds,
    pageUrls,
  );

  return rows.map((row) => ({
    date: row.date,
    clicks: toNumber(row.clicks),
    impressions: toNumber(row.impressions),
    position: toNullableNumber(row.position),
  }));
}
