import { db } from "#server/db";
import {
  projects,
  projectGscProperties,
  gscDailyPage,
  gscDailyPageCountry,
} from "#server/db/schema.postgres";
import { and, eq, gte, inArray } from "drizzle-orm";
import { auth } from "#server/utils/auth";
import { getProjectPerformanceRequestFilters } from "#server/utils/project-performance-filters";

type PageBucket = {
  url: string;
  clicks: number;
  impressions: number;
  weightedPositionTotal: number;
  weightTotal: number;
};

type ProjectRow = {
  id: number;
};

type PropertyRow = {
  id: number;
};

type DailyPageRow = {
  pageUrl: string;
  clicks: number;
  impressions: number;
  position: number;
};

export default defineEventHandler(async (event) => {
  const session = await auth.api.getSession({ headers: event.headers });
  const filters = getProjectPerformanceRequestFilters(event);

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

  if (propertyIds.length === 0) {
    return { pages: [] };
  }

  const pageRows =
    filters.country === "all"
      ? await db
          .select()
          .from(gscDailyPage)
          .where(
            and(
              inArray(gscDailyPage.projectGscPropertyId, propertyIds),
              gte(gscDailyPage.date, filters.since),
            ),
          )
          .execute()
      : await db
          .select()
          .from(gscDailyPageCountry)
          .where(
            and(
              inArray(gscDailyPageCountry.projectGscPropertyId, propertyIds),
              gte(gscDailyPageCountry.date, filters.since),
              eq(gscDailyPageCountry.country, filters.country),
            ),
          )
          .execute();

  const pageMap = new Map<string, PageBucket>();

  const typedPageRows = pageRows as DailyPageRow[];

  for (const row of typedPageRows) {
    if (!pageMap.has(row.pageUrl)) {
      pageMap.set(row.pageUrl, {
        url: row.pageUrl,
        clicks: 0,
        impressions: 0,
        weightedPositionTotal: 0,
        weightTotal: 0,
      });
    }

    const bucket = pageMap.get(row.pageUrl)!;
    const weight = Math.max(row.impressions || 0, 1);

    bucket.clicks += row.clicks || 0;
    bucket.impressions += row.impressions || 0;
    bucket.weightedPositionTotal += (row.position || 0) * weight;
    bucket.weightTotal += weight;
  }

  const pages = Array.from(pageMap.values())
    .map((bucket) => ({
      url: bucket.url,
      clicks: bucket.clicks,
      impressions: bucket.impressions,
      ctr:
        bucket.impressions > 0
          ? Math.round((bucket.clicks / bucket.impressions) * 100 * 100) / 100
          : 0,
      position:
        bucket.weightTotal > 0
          ? Math.round(
              (bucket.weightedPositionTotal / bucket.weightTotal) * 100,
            ) / 100
          : 0,
    }))
    .sort((a, b) => b.clicks - a.clicks);

  return { pages };
});
