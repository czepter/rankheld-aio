import { createError, defineEventHandler, getRouterParams, readBody } from "h3";
import { and, eq } from "drizzle-orm";

import { db } from "#server/db";
import { projects } from "#server/db/schema.postgres";
import { auth } from "#server/utils/auth";
import {
  getTrackedKeywordDetail,
  projectDomain,
  updateTrackedKeyword,
} from "#server/utils/serp-keywords";

export default defineEventHandler(async (event) => {
  const session = await auth.api.getSession({ headers: event.headers });
  if (!session?.user?.id) throw createError({ statusCode: 401 });

  const { cuid, id } = getRouterParams(event);
  const [project] = await db
    .select({ id: projects.id, rootUrl: projects.rootUrl })
    .from(projects)
    .where(
      and(
        eq(projects.cuid, cuid as string),
        eq(projects.userId, session.user.id),
      ),
    )
    .limit(1);
  if (!project) throw createError({ statusCode: 404 });

  const body = await readBody<{
    active?: boolean;
    targetPageId?: string | null;
    groupId?: string | null;
  }>(event);

  const result = await updateTrackedKeyword(project.id, id as string, {
    active: body?.active,
    targetPageId: body?.targetPageId,
    groupId: body?.groupId,
  });

  if (!result.ok) {
    if (result.reason === "target_page_not_found") {
      throw createError({ statusCode: 404, statusMessage: "target_page_not_found" });
    }
    throw createError({ statusCode: 404, statusMessage: "not_found" });
  }

  const detail = await getTrackedKeywordDetail(
    project.id,
    projectDomain(project.rootUrl),
    id as string,
  );
  if (!detail) throw createError({ statusCode: 404, statusMessage: "not_found" });

  return detail;
});
