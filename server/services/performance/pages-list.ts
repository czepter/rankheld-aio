import * as cwvRunRepo from "#server/repositories/cwv-run.repo";
import * as gscDailyPageRepo from "#server/repositories/gsc-daily-page.repo";
import * as gscPropertyRepo from "#server/repositories/gsc-property.repo";
import * as pageRepo from "#server/repositories/page.repo";
import * as pageInspectionRepo from "#server/repositories/page-inspection-event.repo";
import * as recommendationRunRepo from "#server/repositories/recommendation-run.repo";
import {
  getClsStatus,
  getInpStatus,
  getLcpStatus,
} from "#server/services/cwv/report";
import { loadSitemapCoverage } from "#server/services/pages/sitemap-coverage";
import { requireProjectAccess } from "#server/services/projects/access";
import type { ProjectPerformanceRequestFilters } from "#server/utils/project-performance-filters";
import {
  aggregateProjectPages,
  attributedProjectPageUrls,
  summarizeUnattributedProjectPageRows,
  canonicalProjectPageIdentities,
  classifyProjectPageLifecycle,
  createProjectPageCanonicalResolver,
  filterProjectPagesByHttpStatus,
  pageIdentityKey,
  preferredPageIdentity,
  statusBucket,
  summarizeProjectPages,
  type ProjectPageIdentity,
  type SitemapState,
  type normalizeProjectPageHttpStatusFilter,
} from "#server/utils/project-pages";

import type { Actor } from "#server/services/context";
import type { CwvStatus } from "#server/services/cwv/report";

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
 * Throws `ServiceError(404)` (via `requireProjectAccess`) when the project
 * does not exist or is not owned by this user.
 */
export async function getProjectPages(
  userId: Actor,
  projectCuid: string,
  filters: ProjectPerformanceRequestFilters,
  httpStatusFilter: ReturnType<typeof normalizeProjectPageHttpStatusFilter>,
  isAllMode: boolean,
  now: Date = new Date(),
): Promise<ProjectPagesResult> {
  const project = await requireProjectAccess(
    userId,
    projectCuid,
    "project.read",
  );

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
  const canonicalResolver = createProjectPageCanonicalResolver(pageIdentities);
  const trendBuckets = new Map<string, DailyPageTrendBucket>();

  for (const row of typedPageRows) {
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
  /* Without data from before the period, "first seen in it" says nothing:
     every page would count as new. */
  const earlierRows = await gscDailyPageRepo.distinctPagesBefore(
    propertyIds,
    filters.startDate,
  );
  const seenEarlier = attributedProjectPageUrls(earlierRows, pageIdentities);
  const performancePagesWithChange = performancePages.map((page) => {
    const bucket = trendBuckets.get(page.url);

    return {
      ...page,
      isNew: earlierRows.length > 0 && !seenEarlier.has(page.url),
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

export type ProjectPageTechnicalRow = {
  id: string;
  url: string;
  title: string | null;
  statusCode: number | null;
  lifecycleState: ReturnType<typeof classifyProjectPageLifecycle>;
  cwvStatus: CwvStatus | null;
  inSitemap: boolean;
  /** Exact membership is `inSitemap`; this also credits a redirect whose target is listed. */
  sitemapState: SitemapState;
  /** Google's verdict of the newest URL inspection; null if never inspected. */
  googleVerdict: string | null;
  /** When that inspection ran, ISO. */
  googleInspectedAt: string | null;
  /** What the crawl last read, for Rankheld's own indexability. */
  metaRobots: string | null;
  robotsBlocked: boolean | null;
  /** When the page was last checked, ISO; null if never. */
  lastStatusCheckAt: string | null;
  /** Search Console clicks of the requested period. */
  clicks: number;
  /** Counted by the noindex row of "Maßnahmen"; absent otherwise. */
  noindexWithClicks?: boolean;
  /** Counted by the canonical row of "Maßnahmen"; absent otherwise. */
  canonicalElsewhereWithClicks?: boolean;
};

export type ProjectPagesTechnicalResult = {
  pages: ProjectPageTechnicalRow[];
  summary: {
    existing: number;
    pending: number;
    redirected: number;
    virtual: number;
    httpStatusDistribution: Record<
      "2xx" | "3xx" | "4xx" | "5xx" | "unknown",
      number
    >;
  };
};

/**
 * Search Console clicks per page address, attributed like the pages list: a
 * row of a non-canonical address counts for its canonical page.
 */
async function clicksByPageKey(
  propertyIds: number[],
  pageRows: Awaited<ReturnType<typeof pageRepo.listByProjectId>>,
  filters: ProjectPerformanceRequestFilters,
  now: Date,
): Promise<Map<string, number>> {
  if (propertyIds.length === 0) return new Map();
  const { recentSince, previousSince } = calculateTrendWindows(now);
  const rows = (await gscDailyPageRepo.aggregatedPagesByDateRange(
    propertyIds,
    filters.startDate,
    filters.endDate,
    filters.country,
    recentSince,
    previousSince,
  )) as DailyPageRow[];
  const clicks = new Map<string, number>();
  for (const page of aggregateProjectPages(rows, pageRows)) {
    const key = pageIdentityKey(page.url) ?? page.url;
    clicks.set(key, (clicks.get(key) ?? 0) + page.clicks);
  }
  return clicks;
}

function worstCwvStatus(statuses: Array<CwvStatus | null>): CwvStatus | null {
  const present = statuses.filter(
    (status): status is CwvStatus => status !== null,
  );
  if (present.length === 0) return null;
  if (present.includes("poor")) return "poor";
  if (present.includes("needs-improvement")) return "needs-improvement";
  return "good";
}

/**
 * The URLs the noindex and canonical rows of "Maßnahmen" count, over the
 * window they were computed on, so the list their links open shows the same.
 */
async function pagesFlaggedByRules(
  projectId: number,
  propertyIds: number[],
  run: Awaited<ReturnType<typeof recommendationRunRepo.findByProject>>,
) {
  const window =
    run?.windowStart && run.windowEnd
      ? { startDate: run.windowStart, endDate: run.windowEnd }
      : null;
  if (!window || propertyIds.length === 0) {
    return {
      noindex: new Set<string>(),
      canonicalElsewhere: new Set<string>(),
    };
  }
  const { noindex, canonicalElsewhere } = await pageRepo.listRuleFlaggedUrls(
    projectId,
    propertyIds,
    window,
  );
  return {
    noindex: new Set(noindex),
    canonicalElsewhere: new Set(canonicalElsewhere),
  };
}

/**
 * Technical/onpage overview: CWV status, HTTP status/lifecycle state, and
 * sitemap membership per page. Every page of the crawl is listed whether or
 * not Search Console is connected (unlike `getProjectPages` above, which is
 * GSC-click-driven and silently returns nothing for a project with no
 * connected property); `filters` only choose the period of `clicks`. The
 * `pages` table is the bridge entity this reads directly off of.
 */
export async function getProjectPagesTechnicalOverview(
  actor: Actor,
  projectCuid: string,
  filters: ProjectPerformanceRequestFilters,
  now: Date = new Date(),
): Promise<ProjectPagesTechnicalResult> {
  // Wave 1: auth gate.
  const project = await requireProjectAccess(
    actor,
    projectCuid,
    "project.read",
  );

  // Wave 2 (0 hypertables): base project pages, GSC properties, and recommendation run.
  const [pageRows, propertyRows, recommendationRun] = await Promise.all([
    pageRepo.listByProjectId(project.id),
    gscPropertyRepo.findByProjectIds([project.id]),
    recommendationRunRepo.findByProject(project.id),
  ]);
  const propertyIds = propertyRows.map((property) => property.id);

  // Wave 3 (<= 2 hypertables): sitemap coverage (page_state_events -> sitemap_url_membership_events)
  // + GSC page clicks (gsc_daily_page*).
  const [{ liveSitemapUrls, stateOf }, clicks] = await Promise.all([
    loadSitemapCoverage(project.id, pageRows),
    clicksByPageKey(propertyIds, pageRows, filters, now),
  ]);

  // Wave 4 (<= 2 hypertables): rule-flagged URLs (gsc_daily_page) + latest Google inspection verdicts (page_inspection_events).
  const [flagged, latestVerdictRows] = await Promise.all([
    pagesFlaggedByRules(project.id, propertyIds, recommendationRun),
    pageInspectionRepo.listLatestVerdictsForProject(project.id),
  ]);
  const latestGoogleVerdictByPageId = new Map(
    latestVerdictRows.map((row) => [row.pageId, row]),
  );

  // Wave 5 (1 hypertable): latest CWV vitals (cwv_runs).
  const cwvRuns = await cwvRunRepo.listLatestVitalsByProjectId(project.id);
  const latestCwvRunByPageId = new Map<number, (typeof cwvRuns)[number]>();
  for (const run of cwvRuns) {
    if (!latestCwvRunByPageId.has(run.pageId)) {
      latestCwvRunByPageId.set(run.pageId, run);
    }
  }
  const cwvStatusByPageId = new Map<number, CwvStatus | null>();
  for (const [pageId, run] of latestCwvRunByPageId) {
    cwvStatusByPageId.set(
      pageId,
      worstCwvStatus([
        run.lcp != null ? getLcpStatus(run.lcp) : null,
        run.inp != null ? getInpStatus(run.inp) : null,
        run.cls != null ? getClsStatus(run.cls) : null,
      ]),
    );
  }

  const summary = {
    existing: 0,
    pending: 0,
    redirected: 0,
    virtual: 0,
    httpStatusDistribution: {
      "2xx": 0,
      "3xx": 0,
      "4xx": 0,
      "5xx": 0,
      unknown: 0,
    },
  };

  // `/foo` and `/foo/` are one page: the crawl stores both (one usually a 301
  // to the other), so show a single row, preferring the variant that answers 2xx.
  const variantsByKey = new Map<string, typeof pageRows>();
  for (const page of pageRows) {
    const key = pageIdentityKey(page.url) ?? page.url;
    variantsByKey.set(key, [...(variantsByKey.get(key) ?? []), page]);
  }

  const pages = [...variantsByKey.values()]
    .map((variants) => {
      const live = variants.filter((v) => statusBucket(v.statusCode) === "2xx");
      const page = (live.length > 0 ? live : variants).reduce<
        (typeof variants)[number] | undefined
      >(preferredPageIdentity, undefined)!;
      const inSitemap = variants.some((v) => liveSitemapUrls.has(v.url));
      const variantStates = variants.map(stateOf);
      const sitemapState: SitemapState = variantStates.includes("listed")
        ? "listed"
        : variantStates.includes("redirect-target-listed")
          ? "redirect-target-listed"
          : "missing";
      const lifecycleState = classifyProjectPageLifecycle(
        page.statusCode,
        inSitemap,
      );
      summary[lifecycleState]++;
      summary.httpStatusDistribution[statusBucket(page.statusCode)]++;
      // Either spelling of the address may have been the one inspected.
      const google = variants
        .map((v) => latestGoogleVerdictByPageId.get(v.id))
        .filter((row) => row !== undefined)
        .sort((a, b) => b.capturedAt.getTime() - a.capturedAt.getTime())[0];

      return {
        id: page.cuid,
        url: page.url,
        title: page.title,
        statusCode: page.statusCode,
        lifecycleState,
        cwvStatus:
          cwvStatusByPageId.get(page.id) ??
          variants
            .map((v) => cwvStatusByPageId.get(v.id))
            .find((status) => status != null) ??
          null,
        inSitemap,
        sitemapState,
        googleVerdict: google?.verdict ?? null,
        googleInspectedAt: google?.capturedAt.toISOString() ?? null,
        metaRobots: page.metaRobots,
        robotsBlocked: page.robotsBlocked,
        lastStatusCheckAt: page.lastStatusCheckAt?.toISOString() ?? null,
        clicks: clicks.get(pageIdentityKey(page.url) ?? page.url) ?? 0,
        ...(variants.some((v) => flagged.noindex.has(v.url)) && {
          noindexWithClicks: true,
        }),
        ...(variants.some((v) => flagged.canonicalElsewhere.has(v.url)) && {
          canonicalElsewhereWithClicks: true,
        }),
      };
    })
    .sort((a, b) => a.url.localeCompare(b.url));

  return { pages, summary };
}
