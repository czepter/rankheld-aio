import * as gscDailyPageRepo from "#server/repositories/gsc-daily-page.repo";
import * as gscPropertyRepo from "#server/repositories/gsc-property.repo";
import * as pageRepo from "#server/repositories/page.repo";
import { requireOwnedProject } from "#server/services/projects/ownership";
import type { ProjectPerformanceRequestFilters } from "#server/utils/project-performance-filters";
import {
  aggregateProjectPages,
  summarizeUnattributedProjectPageRows,
  canonicalProjectPageIdentities,
  classifyProjectPageLifecycle,
  filterProjectPagesByHttpStatus,
  resolveCanonicalProjectPageIdentity,
  summarizeProjectPages,
  type ProjectPageIdentity,
  type normalizeProjectPageHttpStatusFilter,
} from "#server/utils/project-pages";

type DailyPageRow = {
  pageId?: number | null;
  pageUrl: string;
  clicks: number;
  impressions: number;
  position: number;
  recentWeightedPositionTotal: unknown;
  recentWeightTotal: unknown;
  previousWeightedPositionTotal: unknown;
  previousWeightTotal: unknown;
};

type DailyPageTrendBucket = {
  recentWeightedPositionTotal: number;
  recentWeightTotal: number;
  previousWeightedPositionTotal: number;
  previousWeightTotal: number;
  clicks: number;
  impressions: number;
};

function toNumber(value: unknown): number {
  const number = Number(value ?? 0);
  return Number.isFinite(number) ? number : 0;
}

function toNullableNumber(value: unknown): number | null {
  if (value === null || value === undefined) return null;
  const number = Number(value);
  return Number.isFinite(number) ? number : null;
}

function calculatePosition(
  weightedTotal: number | null,
  weightTotal: number | null,
) {
  if (weightedTotal === null) return null;
  if (weightTotal === null || weightTotal === 0) return null;
  return weightedTotal / weightTotal;
}

function calculatePositionChange(
  recentWeightedPositionTotal: unknown,
  recentWeightTotal: unknown,
  previousWeightedPositionTotal: unknown,
  previousWeightTotal: unknown,
) {
  const recentPosition = calculatePosition(
    toNullableNumber(recentWeightedPositionTotal),
    toNullableNumber(recentWeightTotal),
  );
  const previousPosition = calculatePosition(
    toNullableNumber(previousWeightedPositionTotal),
    toNullableNumber(previousWeightTotal),
  );

  if (recentPosition === null || previousPosition === null) {
    return 0;
  }

  return Math.round((previousPosition - recentPosition) * 10) / 10;
}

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

export type ProjectPagesResult = {
  pages: unknown[];
  summary: unknown;
};

/**
 * Domain-level project pages list (with the "mode=all" bare-identity
 * variant), ready for an adapter to serialize. Moved from
 * server/api/projects/[cuid]/pages.get.ts with database calls routed
 * through repositories; the aggregation logic itself is unchanged —
 * including its known bug (a `gsc_daily_page` row whose URL has no matching
 * `pages` row is silently dropped), which the endpoint's characterization
 * snapshot deliberately freezes.
 *
 * `httpStatusFilter` and `mode` are pre-parsed by the adapter (the same way
 * `filters` is), since both come from page-specific query params
 * (`normalizeProjectPageHttpStatusFilter(query.httpStatus)` and
 * `query.mode === "all"`) rather than `getProjectPerformanceRequestFilters`.
 *
 * Throws `ServiceError(404)` (via `requireOwnedProject`) when the project
 * does not exist or is not owned by this user.
 */
export async function getProjectPages(
  userId: string,
  projectCuid: string,
  filters: ProjectPerformanceRequestFilters,
  httpStatusFilter: ReturnType<typeof normalizeProjectPageHttpStatusFilter>,
  isAllMode: boolean,
  now: Date = new Date(),
): Promise<ProjectPagesResult> {
  const project = await requireOwnedProject(userId, projectCuid);

  const propertyRows = await gscPropertyRepo.findByProjectIds([project.id]);
  const propertyIds = propertyRows.map((p) => p.id);

  const pageIdentityRows = await pageRepo.listByProjectId(project.id);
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

  if (isAllMode) {
    const liveSitemapUrls = await pageRepo.findLiveSitemapMembershipUrlSet(
      project.id,
      pageIdentities.map((page) => page.url),
    );
    const existingPages = canonicalProjectPageIdentities(pageIdentities).filter(
      (page) =>
        classifyProjectPageLifecycle(
          page.statusCode,
          liveSitemapUrls.has(page.url),
        ) === "existing",
    );

    return {
      pages: existingPages.map((page) => ({
        id: page.cuid,
        title: page.title,
        url: page.url,
        statusCode: page.statusCode,
        clicks: 0,
        impressions: 0,
        ctr: 0,
        position: null,
        change: 0,
      })),
      summary: summarizeProjectPages([], pageIdentities),
    };
  }

  if (propertyIds.length === 0) {
    return {
      pages: filterProjectPagesByHttpStatus(
        [],
        pageIdentities,
        httpStatusFilter,
      ),
      summary: summarizeProjectPages([], pageIdentities),
    };
  }

  const { recentSince, previousSince } = calculateTrendWindows(now);
  const pageRows = await gscDailyPageRepo.aggregatedPagesByDateRange(
    propertyIds,
    filters.startDate,
    filters.endDate,
    filters.country,
    recentSince,
    previousSince,
  );

  const typedPageRows = pageRows as DailyPageRow[];
  const pageIdentityById = new Map(
    pageIdentities.map((page) => [page.id, page]),
  );
  const pageIdentityByUrl = new Map(
    pageIdentities.map((page) => [page.url, page]),
  );
  const trendBuckets = new Map<string, DailyPageTrendBucket>();

  for (const row of typedPageRows) {
    const matchedIdentity =
      typeof row.pageId === "number"
        ? (pageIdentityById.get(row.pageId) ??
          pageIdentityByUrl.get(row.pageUrl))
        : pageIdentityByUrl.get(row.pageUrl);
    const canonicalIdentity = matchedIdentity
      ? resolveCanonicalProjectPageIdentity(matchedIdentity, pageIdentities)
      : null;
    const trendKey = canonicalIdentity?.url ?? row.pageUrl;

    const existing = trendBuckets.get(trendKey) ?? {
      recentWeightedPositionTotal: 0,
      recentWeightTotal: 0,
      previousWeightedPositionTotal: 0,
      previousWeightTotal: 0,
      clicks: 0,
      impressions: 0,
    };

    existing.recentWeightedPositionTotal +=
      toNullableNumber(row.recentWeightedPositionTotal) ?? 0;
    existing.recentWeightTotal += toNullableNumber(row.recentWeightTotal) ?? 0;
    existing.previousWeightedPositionTotal +=
      toNullableNumber(row.previousWeightedPositionTotal) ?? 0;
    existing.previousWeightTotal +=
      toNullableNumber(row.previousWeightTotal) ?? 0;
    existing.clicks += toNumber(row.clicks);
    existing.impressions += toNumber(row.impressions);
    trendBuckets.set(trendKey, existing);
  }

  // Spec 6.3 finding 2: every row `aggregateProjectPages` cannot attribute to
  // a page is dropped, so this has to be measured on `typedPageRows` — the
  // raw rows — before that call, not after it.
  const unattributed = summarizeUnattributedProjectPageRows(
    typedPageRows,
    pageIdentities,
  );
  const performancePages = aggregateProjectPages(typedPageRows, pageIdentities);
  const performancePagesWithChange = performancePages.map((page) => {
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
  const pages = filterProjectPagesByHttpStatus(
    performancePagesWithChange,
    pageIdentities,
    httpStatusFilter,
  );

  return {
    pages,
    summary: summarizeProjectPages(
      performancePagesWithChange,
      pageIdentities,
      unattributed,
    ),
  };
}
