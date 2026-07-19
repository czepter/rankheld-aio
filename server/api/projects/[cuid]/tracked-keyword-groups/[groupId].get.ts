import { and, eq } from "drizzle-orm";

import { db } from "#server/db";
import { projects, trackedKeywordGroups, trackedKeywords } from "#server/db/schema.postgres";
import { resolveOwnedProject } from "#server/utils/keyword-groups";
import { listTrackedKeywordDtos, projectDomain } from "#server/utils/serp-keywords";
import { loadTrackedKeywordGroupsWithRules, resolveTrackedKeywordGroup } from "#server/utils/tracked-keyword-groups";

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
  const [groups, dtos, trackedRows] = await Promise.all([
    loadTrackedKeywordGroupsWithRules(project.id),
    listTrackedKeywordDtos(project.id, projectDomain(row?.rootUrl ?? "")),
    db
      .select({ cuid: trackedKeywords.cuid, normalizedKeyword: trackedKeywords.normalizedKeyword, groupId: trackedKeywords.groupId })
      .from(trackedKeywords)
      .where(eq(trackedKeywords.projectId, project.id)),
  ]);

  const memberCuids = new Set(
    trackedRows
      .filter((r) => resolveTrackedKeywordGroup(r.normalizedKeyword, r.groupId, groups)?.id === group.id)
      .map((r) => r.cuid),
  );

  return {
    id: group.cuid,
    name: group.name,
    keywords: dtos.filter((d) => memberCuids.has(d.id)),
  };
});
