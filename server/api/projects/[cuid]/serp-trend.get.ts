import { eq } from "drizzle-orm";

import { db } from "#server/db";
import { projects } from "#server/db/schema.postgres";
import { resolveOwnedProject } from "#server/utils/keyword-groups";
import { getProjectSerpTrend, projectDomain } from "#server/utils/serp-keywords";
import type { SerpTrendResponse } from "~~/shared/types/serp-rankings";

export default defineEventHandler(
  async (event): Promise<SerpTrendResponse> => {
    const { project } = await resolveOwnedProject(event);
    const [row] = await db
      .select({ rootUrl: projects.rootUrl })
      .from(projects)
      .where(eq(projects.id, project.id))
      .limit(1);

    const query = getQuery(event);
    const days = Number(query.days) > 0 ? Number(query.days) : 90;

    const trend = await getProjectSerpTrend(
      project.id,
      projectDomain(row?.rootUrl ?? ""),
      days,
    );
    return { trend };
  },
);
