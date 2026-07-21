import { defineEventHandler } from "h3";
import { and, asc, eq } from "drizzle-orm";

import { db } from "#server/db";
import { pages, projects } from "#server/db/schema.postgres";
import { auth } from "#server/utils/auth";

export default defineEventHandler(async (event) => {
  const session = await auth.api.getSession({ headers: event.headers });
  if (!session?.user?.id) throw createError({ statusCode: 401 });

  const { cuid } = getRouterParams(event);
  const [project] = await db
    .select({ id: projects.id })
    .from(projects)
    .where(
      and(
        eq(projects.cuid, cuid as string),
        eq(projects.userId, session.user.id),
      ),
    )
    .limit(1);
  if (!project) throw createError({ statusCode: 404 });

  const rows = await db
    .select({ id: pages.cuid, url: pages.url })
    .from(pages)
    .where(and(eq(pages.projectId, project.id)))
    .orderBy(asc(pages.url));

  return { pages: rows };
});
