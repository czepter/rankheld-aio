import { defineEventHandler } from "h3";

import { ServiceError } from "#server/services/errors";
import { requireOwnedProject } from "#server/services/projects/ownership";
import { projectDomain } from "#server/services/serp/constants";
import { listTrackedKeywordDtos } from "#server/services/serp/list";
import { summarizeRankings } from "#server/services/serp/trend";
import { auth } from "#server/utils/auth";
import type { RankingsListResponse } from "~~/shared/types/serp-rankings";

export default defineEventHandler(
  async (event): Promise<RankingsListResponse> => {
    const session = await auth.api.getSession({ headers: event.headers });
    if (!session?.user?.id) throw createError({ statusCode: 401 });

    const { cuid } = getRouterParams(event);

    try {
      const project = await requireOwnedProject(session.user.id, cuid as string);

      const keywords = await listTrackedKeywordDtos(
        project.id,
        projectDomain(project.rootUrl),
      );

      return { summary: summarizeRankings(keywords), keywords };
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
