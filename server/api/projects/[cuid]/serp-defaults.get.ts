import { and, eq } from "drizzle-orm";

import { db } from "~~/server/db";
import { projects } from "~~/server/db/schema.postgres";
import { auth } from "~~/server/utils/auth";

export default defineEventHandler(async (event): Promise<{
  defaultSerpLocationCode: number | null;
  defaultSerpLanguageCode: string | null;
}> => {
  const session = await auth.api.getSession({ headers: event.headers });
  if (!session?.user?.id) throw createError({ statusCode: 401 });

  const { cuid } = getRouterParams(event);
  const [project] = await db
    .select({
      defaultSerpLocationCode: projects.defaultSerpLocationCode,
      defaultSerpLanguageCode: projects.defaultSerpLanguageCode,
    })
    .from(projects)
    .where(
      and(eq(projects.cuid, cuid as string), eq(projects.userId, session.user.id)),
    )
    .limit(1);
  if (!project) throw createError({ statusCode: 404 });

  return project;
});
