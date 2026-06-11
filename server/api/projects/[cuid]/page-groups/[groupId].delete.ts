import { and, eq } from "drizzle-orm";

import { db } from "#server/db";
import { pageGroups } from "#server/db/schema.postgres";
import { resolveOwnedProject } from "#server/utils/keyword-groups";
import { loadPageGroupByCuid } from "#server/utils/page-groups";

const groupDb = db as any;

export default defineEventHandler(async (event) => {
  const { project } = await resolveOwnedProject(event);
  const groupId = getRouterParam(event, "groupId") as string;

  const existing = await loadPageGroupByCuid(project.id, groupId);
  if (!existing) throw createError({ statusCode: 404 });

  await groupDb
    .delete(pageGroups)
    .where(
      and(eq(pageGroups.id, existing.id), eq(pageGroups.projectId, project.id)),
    );

  return { ok: true };
});
