import { auth } from "#server/utils/auth";
import { handleServiceError } from "#server/utils/service-error-http";
import { parseTeamQuery } from "#server/utils/team-query";
import { listProjectsForUser } from "#server/services/projects/list";

export default defineEventHandler(async (event) => {
  const session = await auth.api.getSession({ headers: event.headers });

  if (!session?.user?.id) {
    throw createError({ statusCode: 401 });
  }

  const teamCuid = parseTeamQuery(event);

  let projectList;
  try {
    projectList = await listProjectsForUser(
      session.user.id,
      new Date(),
      teamCuid,
    );
  } catch (error) {
    handleServiceError(error);
  }

  return {
    projects: projectList.map((project) => ({
      id: project.cuid,
      name: project.name,
      domain: project.rootUrl,
      clicks: project.clicks,
      impressions: project.impressions,
      avgCtr: project.avgCtr,
      avgPosition: project.avgPosition,
      verifiedAt: project.createdAt.toISOString().split("T")[0],
      lastSyncAt: project.latestSyncAt?.toISOString() ?? null,
      signals: project.signals,
      card: project.card,
      analytics: project.analytics,
      /* Draws the sidebar entry of AI visibility (RANKH-130). */
      aiVisibility: project.aiVisibility,
      /* `role`, `ownerName`, `ownerKey` and `team`, only while teams are on. */
      ...project.team,
    })),
  };
});
