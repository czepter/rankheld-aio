import { defineEventHandler, getQuery, getRouterParams } from "h3";

import { ServiceError } from "#server/services/errors";
import { requireOwnedProject } from "#server/services/projects/ownership";
import { projectDomain } from "#server/services/serp/constants";
import { getTrackedKeywordHistory } from "#server/services/serp/history";
import { auth } from "#server/utils/auth";
import type { RankHistoryResponse } from "~~/shared/types/serp-rankings";

export default defineEventHandler(
  async (event): Promise<RankHistoryResponse> => {
    const session = await auth.api.getSession({ headers: event.headers });
    if (!session?.user?.id) throw createError({ statusCode: 401 });

    const { cuid, id } = getRouterParams(event);
    const { range } = getQuery(event);
    const days = range === "7d" ? 7 : range === "1y" ? 365 : 90;

    try {
      const project = await requireOwnedProject(session.user.id, cuid as string);

      const history = await getTrackedKeywordHistory(
        project.id,
        projectDomain(project.rootUrl),
        id as string,
        days,
      );
      if (!history) throw createError({ statusCode: 404 });

      return { history };
    } catch (error) {
      if (error instanceof ServiceError) {
        throw createError(
          error.statusCode < 500
            ? { statusCode: error.statusCode, statusMessage: error.message }
            : { statusCode: error.statusCode },
        );
      }
      throw error;
    }
  },
);
