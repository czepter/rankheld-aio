import { and, eq } from "drizzle-orm";

import { db } from "#server/db";
import { keywordGroups } from "#server/db/schema.postgres";
import {
  loadKeywordGroupByCuid,
  resolveOwnedProject,
} from "#server/utils/keyword-groups";

const groupDb = db as any;

export default defineEventHandler(async (event) => {
  const { project } = await resolveOwnedProject(event);
  const groupId = getRouterParam(event, "groupId") as string;

  const existing = await loadKeywordGroupByCuid(project.id, groupId);
  if (!existing) throw createError({ statusCode: 404 });

  // FK ON DELETE cascade removes the group's rules.
  await groupDb
    .delete(keywordGroups)
    .where(
      and(
        eq(keywordGroups.id, existing.id),
        eq(keywordGroups.projectId, project.id),
      ),
    );

  return { ok: true };
});
