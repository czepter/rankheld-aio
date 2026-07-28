import { defineEventHandler, getRouterParams } from "h3";

import { ServiceError } from "#server/services/errors";
import { requireOwnedProject } from "#server/services/projects/ownership";
import { projectDomain } from "#server/services/serp/constants";
import { getTrackedKeywordDetail } from "#server/services/serp/detail";
import { auth } from "#server/utils/auth";
import type { KeywordRankingDetail } from "~~/shared/types/serp-rankings";

export default defineEventHandler(
  async (event): Promise<KeywordRankingDetail> => {
    const session = await auth.api.getSession({ headers: event.headers });
    if (!session?.user?.id) throw createError({ statusCode: 401 });

    const { cuid, id } = getRouterParams(event);

    try {
      const project = await requireOwnedProject(session.user.id, cuid as string);

      const detail = await getTrackedKeywordDetail(
        project.id,
        projectDomain(project.rootUrl),
        id as string,
      );
      if (!detail) throw createError({ statusCode: 404 });

      return detail;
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
