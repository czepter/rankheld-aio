import { db } from "#server/db";
import { trackedCompetitorDeclines } from "#server/db/schema.postgres";
import { resolveOwnedProject } from "#server/utils/keyword-groups";

export default defineEventHandler(async (event) => {
  const { project } = await resolveOwnedProject(event);
  const domain = decodeURIComponent(getRouterParam(event, "domain") as string);

  await db
    .insert(trackedCompetitorDeclines)
    .values({ projectId: project.id, domain })
    .onConflictDoNothing();

  return { ok: true };
});
