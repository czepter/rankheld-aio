import { db } from "#server/db";
import {
  projects,
  pages as projectPages,
  projectGscProperties,
  gscDailyPage,
  gscDailyPageCountry,
} from "#server/db/schema.postgres";
import { and, desc, eq, gte, inArray, lte, sql } from "drizzle-orm";
import { auth } from "#server/utils/auth";
import { getProjectPerformanceRequestFilters } from "#server/utils/project-performance-filters";
import {
  aggregateProjectPages,
  canonicalProjectPageIdentities,
  filterProjectPagesByHttpStatus,
  normalizeProjectPageHttpStatusFilter,
  resolveCanonicalProjectPageIdentity,
  summarizeProjectPages,
} from "#server/utils/project-pages";
import type { ProjectPageIdentity } from "#server/utils/project-pages";

type ProjectRow = {
  id: number;
};

type PropertyRow = {
  id: number;
};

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

function calculateTrendWindows() {
  const now = new Date();

  const sevenDaysAgo = new Date(now);
  sevenDaysAgo.setDate(now.getDate() - 7);

  const fourteenDaysAgo = new Date(now);
  fourteenDaysAgo.setDate(now.getDate() - 14);

  return {
    recentSince: sevenDaysAgo.toISOString().split("T")[0] as string,
    previousSince: fourteenDaysAgo.toISOString().split("T")[0] as string,
  };
}

export default defineEventHandler(async (event) => {
  const session = await auth.api.getSession({ headers: event.headers });
  const query = getQuery(event);
  const filters = getProjectPerformanceRequestFilters(event);
  const httpStatusFilter = normalizeProjectPageHttpStatusFilter(
    query.httpStatus,
  );

  if (!session?.user?.id) {
    throw createError({ statusCode: 401 });
  }

  const { cuid } = getRouterParams(event);

  const projectRows = await db
    .select()
    .from(projects)
    .where(
      and(
        eq(projects.cuid, cuid as string),
        eq(projects.userId, session.user.id),
      ),
    )
    .limit(1)
    .execute();

  if (projectRows.length === 0) {
    throw createError({ statusCode: 404 });
  }

  const project = projectRows[0] as ProjectRow;

  const propertyRows = await db
    .select()
    .from(projectGscProperties)
    .where(eq(projectGscProperties.projectId, project.id))
    .execute();

  const typedPropertyRows = propertyRows as PropertyRow[];
  const propertyIds = typedPropertyRows.map((p) => p.id);

  const pageIdentityRows = await db
    .select()
    .from(projectPages)
    .where(eq(projectPages.projectId, project.id))
    .execute();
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

  if (getQuery(event).mode === "all") {
    return {
      pages: canonicalProjectPageIdentities(pageIdentities).map((page) => ({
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

  const { recentSince, previousSince } = calculateTrendWindows();
  const pageRows =
    filters.country === "all"
      ? await db
          .select({
            pageId: sql`MAX(${gscDailyPage.pageId})`,
            pageUrl: sql`${gscDailyPage.pageUrl}`,
            clicks: sql`SUM(${gscDailyPage.clicks})`,
            impressions: sql`SUM(${gscDailyPage.impressions})`,
            position: sql`SUM(${gscDailyPage.position} * CASE WHEN ${gscDailyPage.impressions} > 0 THEN ${gscDailyPage.impressions} ELSE 1 END) * 1.0 / NULLIF(SUM(CASE WHEN ${gscDailyPage.impressions} > 0 THEN ${gscDailyPage.impressions} ELSE 1 END), 0)`,
            recentWeightedPositionTotal: sql`SUM(CASE WHEN ${gscDailyPage.date} >= ${recentSince} THEN ${gscDailyPage.position} * CASE WHEN ${gscDailyPage.impressions} > 0 THEN ${gscDailyPage.impressions} ELSE 1 END ELSE 0 END)`,
            recentWeightTotal: sql`SUM(CASE WHEN ${gscDailyPage.date} >= ${recentSince} THEN CASE WHEN ${gscDailyPage.impressions} > 0 THEN ${gscDailyPage.impressions} ELSE 1 END ELSE 0 END)`,
            previousWeightedPositionTotal: sql`SUM(CASE WHEN ${gscDailyPage.date} >= ${previousSince} AND ${gscDailyPage.date} < ${recentSince} THEN ${gscDailyPage.position} * CASE WHEN ${gscDailyPage.impressions} > 0 THEN ${gscDailyPage.impressions} ELSE 1 END ELSE 0 END)`,
            previousWeightTotal: sql`SUM(CASE WHEN ${gscDailyPage.date} >= ${previousSince} AND ${gscDailyPage.date} < ${recentSince} THEN CASE WHEN ${gscDailyPage.impressions} > 0 THEN ${gscDailyPage.impressions} ELSE 1 END ELSE 0 END)`,
          })
          .from(gscDailyPage)
          .where(
            and(
              inArray(gscDailyPage.projectGscPropertyId, propertyIds),
              gte(gscDailyPage.date, filters.startDate),
              lte(gscDailyPage.date, filters.endDate),
            ),
          )
          .groupBy(sql`${gscDailyPage.pageUrl}`)
          .orderBy(desc(sql`SUM(${gscDailyPage.clicks})`))
          .execute()
      : await db
          .select({
            pageId: sql`MAX(${gscDailyPageCountry.pageId})`,
            pageUrl: sql`${gscDailyPageCountry.pageUrl}`,
            clicks: sql`SUM(${gscDailyPageCountry.clicks})`,
            impressions: sql`SUM(${gscDailyPageCountry.impressions})`,
            position: sql`SUM(${gscDailyPageCountry.position} * CASE WHEN ${gscDailyPageCountry.impressions} > 0 THEN ${gscDailyPageCountry.impressions} ELSE 1 END) * 1.0 / NULLIF(SUM(CASE WHEN ${gscDailyPageCountry.impressions} > 0 THEN ${gscDailyPageCountry.impressions} ELSE 1 END), 0)`,
            recentWeightedPositionTotal: sql`SUM(CASE WHEN ${gscDailyPageCountry.date} >= ${recentSince} THEN ${gscDailyPageCountry.position} * CASE WHEN ${gscDailyPageCountry.impressions} > 0 THEN ${gscDailyPageCountry.impressions} ELSE 1 END ELSE 0 END)`,
            recentWeightTotal: sql`SUM(CASE WHEN ${gscDailyPageCountry.date} >= ${recentSince} THEN CASE WHEN ${gscDailyPageCountry.impressions} > 0 THEN ${gscDailyPageCountry.impressions} ELSE 1 END ELSE 0 END)`,
            previousWeightedPositionTotal: sql`SUM(CASE WHEN ${gscDailyPageCountry.date} >= ${previousSince} AND ${gscDailyPageCountry.date} < ${recentSince} THEN ${gscDailyPageCountry.position} * CASE WHEN ${gscDailyPageCountry.impressions} > 0 THEN ${gscDailyPageCountry.impressions} ELSE 1 END ELSE 0 END)`,
            previousWeightTotal: sql`SUM(CASE WHEN ${gscDailyPageCountry.date} >= ${previousSince} AND ${gscDailyPageCountry.date} < ${recentSince} THEN CASE WHEN ${gscDailyPageCountry.impressions} > 0 THEN ${gscDailyPageCountry.impressions} ELSE 1 END ELSE 0 END)`,
          })
          .from(gscDailyPageCountry)
          .where(
            and(
              inArray(gscDailyPageCountry.projectGscPropertyId, propertyIds),
              gte(gscDailyPageCountry.date, filters.startDate),
              lte(gscDailyPageCountry.date, filters.endDate),
              eq(gscDailyPageCountry.country, filters.country),
            ),
          )
          .groupBy(sql`${gscDailyPageCountry.pageUrl}`)
          .orderBy(desc(sql`SUM(${gscDailyPageCountry.clicks})`))
          .execute();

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
    summary: summarizeProjectPages(performancePagesWithChange, pageIdentities),
  };
});
