import { auth } from "#server/utils/auth";
import { db } from "#server/db";
import { projects, projectGscProperties, gscDaily } from "#server/db/schema.postgres";
import { and, eq, gte, inArray } from "drizzle-orm";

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

type DailyRow = {
  projectGscPropertyId: number;
  clicks: number;
  impressions: number;
  position: number;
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

  const propertyToProject = new Map<number, number>();
  for (const row of typedPropertyRows) {
    propertyToProject.set(row.id, row.projectId);
  }

  const propertyIds = typedPropertyRows.map((row) => row.id);

  const thirtyDaysAgo = new Date();
  thirtyDaysAgo.setDate(thirtyDaysAgo.getDate() - 30);
  const thirtyDaysAgoStr = thirtyDaysAgo.toISOString().split("T")[0] as string;

  const dailyRows =
    propertyIds.length > 0
      ? await db
          .select()
          .from(gscDaily)
          .where(
            and(
              inArray(gscDaily.projectGscPropertyId, propertyIds),
              gte(gscDaily.date, thirtyDaysAgoStr),
            ),
          )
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

  const typedDailyRows = dailyRows as DailyRow[];

  for (const row of typedDailyRows) {
    const projectId = propertyToProject.get(row.projectGscPropertyId);
    if (!projectId) continue;

    if (!metricsByProject.has(projectId)) {
      metricsByProject.set(projectId, {
        clicks: 0,
        impressions: 0,
        positionTotal: 0,
        positionCount: 0,
      });
    }

    const bucket = metricsByProject.get(projectId)!;
    bucket.clicks += row.clicks || 0;
    bucket.impressions += row.impressions || 0;
    bucket.positionTotal += row.position || 0;
    bucket.positionCount += 1;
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
