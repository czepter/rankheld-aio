import { createError, defineEventHandler, getRouterParams } from "h3";

import { requireProjectAccess } from "#server/services/projects/access";
import { projectDomain } from "#server/services/serp/constants";
import { listTrackedKeywordDtos } from "#server/services/serp/list";
import { handleServiceError } from "#server/utils/service-error-http";
import { auth } from "#server/utils/auth";
import type { TrackedKeywordListResponse } from "~~/shared/types/serp-rankings";

export default defineEventHandler(
  async (event): Promise<TrackedKeywordListResponse> => {
    const session = await auth.api.getSession({ headers: event.headers });
    if (!session?.user?.id) throw createError({ statusCode: 401 });

    const { cuid } = getRouterParams(event);

    try {
      const project = await requireProjectAccess(
        session.user.id,
        cuid as string,
        "project.read",
      );

      const keywords = await listTrackedKeywordDtos(
        project.id,
        projectDomain(project.rootUrl),
      );
      return { keywords };
    } catch (error) {
      handleServiceError(error);
    }
  },
);
