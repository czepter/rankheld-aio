import { defineEventHandler } from "h3";
import { and, eq } from "drizzle-orm";

import { db } from "#server/db";
import { projects } from "#server/db/schema.postgres";
import { auth } from "#server/utils/auth";
import { getTrackedKeywordDetail, projectDomain } from "#server/utils/serp-keywords";
import type { KeywordRankingDetail } from "~~/shared/types/serp-rankings";

export default defineEventHandler(
  async (event): Promise<KeywordRankingDetail> => {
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

    const detail = await getTrackedKeywordDetail(
      project.id,
      projectDomain(project.rootUrl),
      id as string,
    );
    if (!detail) throw createError({ statusCode: 404 });

    return detail;
  },
);
