import { eq } from "drizzle-orm";

import { db } from "#server/db";
import { projects } from "#server/db/schema.postgres";
import { projectDomain } from "#server/utils/serp-keywords";
import { resolveOwnedProject } from "#server/utils/keyword-groups";
import { listTrackedKeywordGroupDtos } from "#server/utils/tracked-keyword-groups";

export default defineEventHandler(async (event) => {
  const { project } = await resolveOwnedProject(event);
  const [row] = await db
    .select({ rootUrl: projects.rootUrl })
    .from(projects)
    .where(eq(projects.id, project.id))
    .limit(1);
  const groups = await listTrackedKeywordGroupDtos(
    project.id,
    projectDomain(row?.rootUrl ?? ""),
  );
  return { groups };
});
