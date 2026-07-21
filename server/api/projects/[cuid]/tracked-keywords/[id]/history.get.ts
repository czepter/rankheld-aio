import { defineEventHandler, getQuery } from "h3";
import { and, eq } from "drizzle-orm";

import { db } from "#server/db";
import { projects } from "#server/db/schema.postgres";
import { auth } from "#server/utils/auth";
import {
  getTrackedKeywordHistory,
  projectDomain,
} from "#server/utils/serp-keywords";
import type { RankHistoryResponse } from "~~/shared/types/serp-rankings";

export default defineEventHandler(
  async (event): Promise<RankHistoryResponse> => {
    const session = await auth.api.getSession({ headers: event.headers });
    if (!session?.user?.id) throw createError({ statusCode: 401 });

    const { cuid, id } = getRouterParams(event);
    const { range } = getQuery(event);
    const days = range === "7d" ? 7 : range === "1y" ? 365 : 90;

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

    const history = await getTrackedKeywordHistory(
      project.id,
      projectDomain(project.rootUrl),
      id as string,
      days,
    );
    if (!history) throw createError({ statusCode: 404 });

    return { history };
  },
);
