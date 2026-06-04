import { db } from "#server/db";
import {
  projects,
  projectGscProperties,
  gscDailyQuery,
  gscDailyQueryCountry,
} from "#server/db/schema.postgres";
import { and, eq, gte, inArray } from "drizzle-orm";
import { auth } from "#server/utils/auth";
import { getProjectPerformanceRequestFilters } from "#server/utils/project-performance-filters";

type QueryBucket = {
  query: string;
  clicks: number;
  impressions: number;
  weightedPositionTotal: number;
  weightTotal: number;
  recentWeightedPositionTotal: number;
  recentWeightTotal: number;
  previousWeightedPositionTotal: number;
  previousWeightTotal: number;
};

type ProjectRow = {
  id: number;
};

type PropertyRow = {
  id: number;
};

type DailyQueryRow = {
  date: string;
  query: string;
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
    return { queries: [] };
  }

  const now = new Date();

  const sevenDaysAgo = new Date(now);
  sevenDaysAgo.setDate(now.getDate() - 7);
  const sevenDaysAgoStr = sevenDaysAgo.toISOString().split("T")[0] as string;

  const fourteenDaysAgo = new Date(now);
  fourteenDaysAgo.setDate(now.getDate() - 14);
  const fourteenDaysAgoStr = fourteenDaysAgo
    .toISOString()
    .split("T")[0] as string;

  const queryRows =
    filters.country === "all"
      ? await db
          .select()
          .from(gscDailyQuery)
          .where(
            and(
              inArray(gscDailyQuery.projectGscPropertyId, propertyIds),
              gte(gscDailyQuery.date, filters.since),
            ),
          )
          .execute()
      : await db
          .select()
          .from(gscDailyQueryCountry)
          .where(
            and(
              inArray(gscDailyQueryCountry.projectGscPropertyId, propertyIds),
              gte(gscDailyQueryCountry.date, filters.since),
              eq(gscDailyQueryCountry.country, filters.country),
            ),
          )
          .execute();

  const queryMap = new Map<string, QueryBucket>();

  const typedQueryRows = queryRows as DailyQueryRow[];

  for (const row of typedQueryRows) {
    if (!queryMap.has(row.query)) {
      queryMap.set(row.query, {
        query: row.query,
        clicks: 0,
        impressions: 0,
        weightedPositionTotal: 0,
        weightTotal: 0,
        recentWeightedPositionTotal: 0,
        recentWeightTotal: 0,
        previousWeightedPositionTotal: 0,
        previousWeightTotal: 0,
      });
    }

    const bucket = queryMap.get(row.query)!;
    const weight = Math.max(row.impressions || 0, 1);

    bucket.clicks += row.clicks || 0;
    bucket.impressions += row.impressions || 0;
    bucket.weightedPositionTotal += (row.position || 0) * weight;
    bucket.weightTotal += weight;

    if (row.date >= sevenDaysAgoStr) {
      bucket.recentWeightedPositionTotal += (row.position || 0) * weight;
      bucket.recentWeightTotal += weight;
    } else if (row.date >= fourteenDaysAgoStr) {
      bucket.previousWeightedPositionTotal += (row.position || 0) * weight;
      bucket.previousWeightTotal += weight;
    }
  }

  const queries = Array.from(queryMap.values())
    .map((bucket) => {
      const avgPosition =
        bucket.weightTotal > 0
          ? bucket.weightedPositionTotal / bucket.weightTotal
          : 0;

      const recentAvgPosition =
        bucket.recentWeightTotal > 0
          ? bucket.recentWeightedPositionTotal / bucket.recentWeightTotal
          : null;

      const previousAvgPosition =
        bucket.previousWeightTotal > 0
          ? bucket.previousWeightedPositionTotal / bucket.previousWeightTotal
          : null;

      const change =
        recentAvgPosition !== null && previousAvgPosition !== null
          ? previousAvgPosition - recentAvgPosition
          : 0;

      return {
        query: bucket.query,
        clicks: bucket.clicks,
        impressions: bucket.impressions,
        ctr:
          bucket.impressions > 0
            ? Math.round((bucket.clicks / bucket.impressions) * 100 * 100) / 100
            : 0,
        position: Math.round(avgPosition * 100) / 100,
        change: Math.round(change * 10) / 10,
      };
    })
    .sort((a, b) => b.clicks - a.clicks);

  return { queries };
});
