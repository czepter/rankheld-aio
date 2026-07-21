import { and, eq } from "drizzle-orm";

import { db } from "#server/db";
import { trackedCompetitors } from "#server/db/schema.postgres";
import { resolveOwnedProject } from "#server/utils/keyword-groups";

export default defineEventHandler(async (event) => {
  const { project } = await resolveOwnedProject(event);
  const id = getRouterParam(event, "id") as string;

  const [row] = await db
    .select({ id: trackedCompetitors.id })
    .from(trackedCompetitors)
    .where(and(eq(trackedCompetitors.cuid, id), eq(trackedCompetitors.projectId, project.id)))
    .limit(1);
  if (!row) throw createError({ statusCode: 404 });

  await db.delete(trackedCompetitors).where(eq(trackedCompetitors.id, row.id));
  return { ok: true };
});
