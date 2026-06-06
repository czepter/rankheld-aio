import { auth } from "#server/utils/auth";
import { db } from "#server/db";
import { projects, projectGscProperties, gscDaily } from "#server/db/schema.postgres";
import { and, eq, gte, inArray, sql } from "drizzle-orm";

type ProjectRow = {
  id: number;
  cuid: string;
  name: string;
  rootUrl: string;
  createdAt: Date;
};

type ProjectPropertyRow = {
  id: number;
  projectId: number;
};

type ProjectDailyMetricRow = {
  projectId: number;
  clicks: number;
  impressions: number;
  positionTotal: number;
  positionCount: number;
};

export default defineEventHandler(async (event) => {
  const session = await auth.api.getSession({ headers: event.headers });

  if (!session?.user?.id) {
    throw createError({ statusCode: 401 });
  }

  const userProjects = await db
    .select()
    .from(projects)
    .where(eq(projects.userId, session.user.id))
    .execute();

  if (userProjects.length === 0) {
    return { projects: [] };
  }

  const typedProjects = userProjects as ProjectRow[];
  const projectIds = typedProjects.map((p) => p.id);

  const propertyRows = await db
    .select()
    .from(projectGscProperties)
    .where(inArray(projectGscProperties.projectId, projectIds))
    .execute();

  const typedPropertyRows = propertyRows as ProjectPropertyRow[];

  const propertyIds = typedPropertyRows.map((row) => row.id);

  const thirtyDaysAgo = new Date();
  thirtyDaysAgo.setDate(thirtyDaysAgo.getDate() - 30);
  const thirtyDaysAgoStr = thirtyDaysAgo.toISOString().split("T")[0] as string;

  const dailyProjectMetrics =
    propertyIds.length > 0
      ? await db
          .select({
            projectId: sql<number>`${projectGscProperties.projectId}`.as(
              "projectId",
            ),
            clicks: sql<number>`COALESCE(SUM(${gscDaily.clicks}), 0)`,
            impressions: sql<number>`COALESCE(SUM(${gscDaily.impressions}), 0)`,
            positionTotal: sql<number>`COALESCE(SUM(${gscDaily.position}), 0)`,
            positionCount: sql<number>`COUNT(*)`,
          })
          .from(gscDaily)
          .innerJoin(
            projectGscProperties,
            eq(projectGscProperties.id, gscDaily.projectGscPropertyId),
          )
          .where(
            and(
              inArray(projectGscProperties.id, propertyIds),
              gte(gscDaily.date, thirtyDaysAgoStr),
            ),
          )
          .groupBy(sql`${projectGscProperties.projectId}`)
          .execute()
      : [];

  const metricsByProject = new Map<
    number,
    {
      clicks: number;
      impressions: number;
      positionTotal: number;
      positionCount: number;
    }
  >();

  const typedProjectDailyMetrics = dailyProjectMetrics as ProjectDailyMetricRow[];

  for (const row of typedProjectDailyMetrics) {
    metricsByProject.set(row.projectId, {
      clicks: row.clicks || 0,
      impressions: row.impressions || 0,
      positionTotal: row.positionTotal || 0,
      positionCount: row.positionCount || 0,
    });
  }

  return {
    projects: typedProjects.map((project) => {
      const metrics = metricsByProject.get(project.id);
      const clicks = metrics?.clicks ?? 0;
      const impressions = metrics?.impressions ?? 0;
      const avgCtr = impressions > 0 ? (clicks / impressions) * 100 : 0;
      const avgPosition =
        metrics && metrics.positionCount > 0
          ? metrics.positionTotal / metrics.positionCount
          : 0;

      return {
        id: project.cuid,
        name: project.name,
        domain: project.rootUrl,
        clicks,
        impressions,
        avgCtr: Math.round(avgCtr * 100) / 100,
        avgPosition: Math.round(avgPosition * 100) / 100,
        verifiedAt: project.createdAt.toISOString().split("T")[0],
      };
    }),
  };
});
