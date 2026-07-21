import { and, eq } from "drizzle-orm";

import { db } from "#server/db";
import { trackedKeywordGroups } from "#server/db/schema.postgres";
import { resolveOwnedProject } from "#server/utils/keyword-groups";

export default defineEventHandler(async (event) => {
  const { project } = await resolveOwnedProject(event);
  const groupId = getRouterParam(event, "groupId") as string;

  const [group] = await db
    .select({ id: trackedKeywordGroups.id })
    .from(trackedKeywordGroups)
    .where(and(eq(trackedKeywordGroups.cuid, groupId), eq(trackedKeywordGroups.projectId, project.id)))
    .limit(1);
  if (!group) throw createError({ statusCode: 404 });

  await db.delete(trackedKeywordGroups).where(eq(trackedKeywordGroups.id, group.id));
  return { ok: true };
});
