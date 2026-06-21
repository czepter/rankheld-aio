import { eq, sql } from "drizzle-orm";

import { db } from "#server/db";
import {
  gscDaily,
  projectGscProperties,
} from "#server/db/schema.postgres";
import { auth } from "#server/utils/auth";
import {
  loadProjectAnnotations,
  loadProjectForUser,
} from "#server/utils/project-performance-annotations";

const annotationDb = db as any;

export default defineEventHandler(async (event) => {
  const session = await auth.api.getSession({ headers: event.headers });
  if (!session?.user?.id) throw createError({ statusCode: 401 });

  const projectCuid = getRouterParam(event, "cuid");
  if (!projectCuid) throw createError({ statusCode: 404 });

  const project = await loadProjectForUser(projectCuid, session.user.id);

  const query = getQuery(event);
  const startDate =
    typeof query.startDate === "string" ? query.startDate : null;
  const endDate = typeof query.endDate === "string" ? query.endDate : null;
  const keyword = typeof query.keyword === "string" ? query.keyword.trim() : "";
  const page = typeof query.page === "string" ? query.page.trim() : "";
  const [coverage] = await annotationDb
    .select({ dataStartDate: sql<string | null>`MIN(${gscDaily.date})` })
    .from(gscDaily)
    .innerJoin(
      projectGscProperties,
      eq(gscDaily.projectGscPropertyId, projectGscProperties.id),
    )
    .where(eq(projectGscProperties.projectId, project.id));
  const dataStartDate = coverage?.dataStartDate ?? null;

  return {
    dataStartDate,
    annotations: await loadProjectAnnotations({
      projectId: project.id,
      startDate,
      endDate,
      keyword,
      page,
    }),
  };
});
