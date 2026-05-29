import { db } from "../../db/index";
import {
  projects,
  gscDaily,
  projectGscProperties,
} from "../../db/schema.postgres";
import { eq, and, gte, inArray } from "drizzle-orm";
import { auth } from "../../utils/auth";

type TopQuery = {
  query: string;
  clicks: number;
  impressions: number;
  ctr: number;
  position: number;
};

export default defineEventHandler(async (event) => {
  const session = await auth.api.getSession({
    headers: event.headers,
  });

  if (!session?.user?.id) throw createError({ statusCode: 401 });

  const { cuid } = getRouterParams(event);

  const project = await db.query.projects.findFirst({
    where: and(eq(projects.cuid, cuid), eq(projects.userId, session.user!.id)),
  });

  if (!project) throw createError({ statusCode: 404 });

  // Query last 30 days of gsc_daily
  const thirtyDaysAgo = new Date();
  thirtyDaysAgo.setDate(thirtyDaysAgo.getDate() - 30);
  const thirtyDaysAgoStr = thirtyDaysAgo.toISOString().split("T")[0];

  // Get property IDs for this project to prevent IDOR
  const propertyIds = (
    await db
      .select({ id: projectGscProperties.id })
      .from(projectGscProperties)
      .where(eq(projectGscProperties.projectId, project.id))
      .execute()
  ).map((p: { id: number }) => p.id);

  if (propertyIds.length === 0) {
    return {
      projectCuid: cuid,
      period: "30d",
      totalClicks: 0,
      totalImpressions: 0,
      avgCtr: 0,
      avgPosition: 0,
      topQueries: [],
    };
  }

  const dailyRows = await db
    .select()
    .from(gscDaily)
    .where(
      and(
        inArray(gscDaily.projectGscPropertyId, propertyIds),
        gte(gscDaily.date, thirtyDaysAgoStr),
      ),
    )
    .execute();

  const totalClicks = dailyRows.reduce((sum: number, row) => sum + (row.clicks || 0), 0);
  const totalImpressions = dailyRows.reduce(
    (sum: number, row) => sum + (row.impressions || 0),
    0,
  );
  const avgCtr = totalImpressions > 0 ? totalClicks / totalImpressions : 0;
  const avgPosition =
    dailyRows.length > 0
      ? dailyRows.reduce((sum: number, row) => sum + (row.position || 0), 0) / dailyRows.length
      : 0;

  // Top queries from gsc_daily_query (last 30 days) — scoped to this project's properties
  const topQueries = await db.sql`
    SELECT query, SUM(clicks) as clicks, SUM(impressions) as impressions, AVG(ctr) as ctr, AVG(position) as position
    FROM gsc_daily_query
    WHERE project_gsc_property_id = ANY(${propertyIds})
      AND date >= ${thirtyDaysAgoStr}
    GROUP BY query
    ORDER BY SUM(clicks) DESC
    LIMIT 10
  `.execute();

  return {
    projectCuid: cuid,
    period: "30d",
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
  };
});
