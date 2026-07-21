import { and, eq } from "drizzle-orm";

import { db } from "#server/db";
import { projects, trackedKeywordGroups } from "#server/db/schema.postgres";
import { resolveOwnedProject } from "#server/utils/keyword-groups";
import { listTrackedKeywordDtos, projectDomain } from "#server/utils/serp-keywords";

export default defineEventHandler(async (event) => {
  const { project } = await resolveOwnedProject(event);
  const groupId = getRouterParam(event, "groupId") as string;

  const [group] = await db
    .select({ id: trackedKeywordGroups.id, cuid: trackedKeywordGroups.cuid, name: trackedKeywordGroups.name })
    .from(trackedKeywordGroups)
    .where(and(eq(trackedKeywordGroups.cuid, groupId), eq(trackedKeywordGroups.projectId, project.id)))
    .limit(1);
  if (!group) throw createError({ statusCode: 404 });

  const [row] = await db.select({ rootUrl: projects.rootUrl }).from(projects).where(eq(projects.id, project.id)).limit(1);
  // listTrackedKeywordDtos already resolves each keyword's group (manual pin OR
  // rule match) via resolveTrackedKeywordGroup, so membership is just a filter
  // on the resolved groupId — no need to duplicate the resolution here.
  const dtos = await listTrackedKeywordDtos(project.id, projectDomain(row?.rootUrl ?? ""));

  return {
    id: group.cuid,
    name: group.name,
    keywords: dtos.filter((d) => d.groupId === group.cuid),
  };
});
