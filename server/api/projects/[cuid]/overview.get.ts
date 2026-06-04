import { db } from "#server/db";
import {
  projects,
  gscDaily,
  gscDailyQuery,
  gscDailyPage,
  gscDailyCountry,
  gscDailyQueryCountry,
  gscDailyPageCountry,
  projectGscProperties,
} from "#server/db/schema.postgres";
import { eq, and, gte, inArray } from "drizzle-orm";
import { auth } from "#server/utils/auth";
import { getProjectPerformanceRequestFilters } from "#server/utils/project-performance-filters";

type TopQuery = {
  query: string;
  clicks: number;
  impressions: number;
  ctr: number;
  position: number;
};

type TopPage = {
  pageUrl: string;
  clicks: number;
  impressions: number;
  ctr: number;
  position: number;
};

export default defineEventHandler(async (event) => {
  const session = await auth.api.getSession({
    headers: event.headers,
  });
  const filters = getProjectPerformanceRequestFilters(event);

  if (!session?.user?.id) throw createError({ statusCode: 401 });

  const { cuid } = getRouterParams(event);

  const projectRows = await db
    .select()
    .from(projects)
    .where(
      and(
        eq(projects.cuid, cuid as string),
        eq(projects.userId, session.user!.id),
      ),
    )
    .limit(1)
    .execute();

  if (projectRows.length === 0) throw createError({ statusCode: 404 });
  const project = projectRows[0];

  // Get property IDs for this project to prevent IDOR
  const propertyRows = await db
    .select()
    .from(projectGscProperties)
    .where(eq(projectGscProperties.projectId, project!.id))
    .execute();

  const propertyIds = propertyRows.map((p: { id: number }) => p.id);

  if (propertyIds.length === 0) {
    return {
      projectCuid: cuid,
      period: filters.period,
      totalClicks: 0,
      totalImpressions: 0,
      avgCtr: 0,
      avgPosition: 0,
      topQueries: [],
      topPages: [],
    };
  }

  const dailyRows =
    filters.country === "all"
      ? await db
          .select()
          .from(gscDaily)
          .where(
            and(
              inArray(gscDaily.projectGscPropertyId, propertyIds),
              gte(gscDaily.date, filters.since),
            ),
          )
          .execute()
      : await db
          .select()
          .from(gscDailyCountry)
          .where(
            and(
              inArray(gscDailyCountry.projectGscPropertyId, propertyIds),
              gte(gscDailyCountry.date, filters.since),
              eq(gscDailyCountry.country, filters.country),
            ),
          )
          .execute();

  const totalClicks = dailyRows.reduce(
    (sum: number, row) => sum + (row.clicks || 0),
    0,
  );
  const totalImpressions = dailyRows.reduce(
    (sum: number, row) => sum + (row.impressions || 0),
    0,
  );
  const avgCtr = totalImpressions > 0 ? totalClicks / totalImpressions : 0;
  const avgPosition =
    dailyRows.length > 0
      ? dailyRows.reduce((sum: number, row) => sum + (row.position || 0), 0) /
        dailyRows.length
      : 0;

  // Top queries from GSC rows scoped to this project's properties.
  // Aggregate query data in-memory to work with both SQLite and Postgres dialects
  const allQueryRows =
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

  // Group by query and aggregate
  const queryMap = new Map<string, TopQuery>();
  allQueryRows.forEach((row) => {
    if (queryMap.has(row.query)) {
      const existing = queryMap.get(row.query)!;
      existing.clicks += row.clicks;
      existing.impressions += row.impressions;
      existing.ctr = (existing.ctr + row.ctr) / 2; // Average CTR
      existing.position = (existing.position + row.position) / 2; // Average position
    } else {
      queryMap.set(row.query, {
        query: row.query,
        clicks: row.clicks,
        impressions: row.impressions,
        ctr: row.ctr,
        position: row.position,
      });
    }
  });

  // Sort by clicks descending and take top 10
  const topQueries = Array.from(queryMap.values())
    .sort((a, b) => b.clicks - a.clicks)
    .slice(0, 10);

  // Top pages from GSC rows scoped to this project's properties.
  const allPageRows =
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

  const pageMap = new Map<string, TopPage>();
  allPageRows.forEach((row) => {
    if (pageMap.has(row.pageUrl)) {
      const existing = pageMap.get(row.pageUrl)!;
      existing.clicks += row.clicks;
      existing.impressions += row.impressions;
      existing.ctr = (existing.ctr + row.ctr) / 2;
      existing.position = (existing.position + row.position) / 2;
    } else {
      pageMap.set(row.pageUrl, {
        pageUrl: row.pageUrl,
        clicks: row.clicks,
        impressions: row.impressions,
        ctr: row.ctr,
        position: row.position,
      });
    }
  });

  const topPages = Array.from(pageMap.values())
    .sort((a, b) => b.clicks - a.clicks)
    .slice(0, 10);

  return {
    projectCuid: cuid,
    period: filters.period,
    totalClicks,
    totalImpressions,
    avgCtr: Math.round(avgCtr * 10000) / 10000,
    avgPosition: Math.round(avgPosition * 100) / 100,
    topQueries: topQueries.map((q: TopQuery) => ({
      query: q.query,
      clicks: q.clicks,
      impressions: q.impressions,
      ctr: Math.round(q.ctr * 10000) / 10000,
      position: Math.round(q.position * 100) / 100,
    })),
    topPages: topPages.map((p: TopPage) => ({
      url: p.pageUrl,
      clicks: p.clicks,
      impressions: p.impressions,
      ctr: Math.round(p.ctr * 10000) / 10000,
      position: Math.round(p.position * 100) / 100,
    })),
  };
});
