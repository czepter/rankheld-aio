import { createError, defineEventHandler, getRouterParams } from "h3";

import { ServiceError } from "#server/services/errors";
import { requireOwnedProject } from "#server/services/projects/ownership";
import { projectDomain } from "#server/services/serp/constants";
import { getTrackedKeywordSnapshot } from "#server/services/serp/snapshot";
import { auth } from "#server/utils/auth";
import type { SerpSnapshot } from "~~/shared/types/serp-rankings";

export default defineEventHandler(
  async (event): Promise<SerpSnapshot> => {
    const session = await auth.api.getSession({ headers: event.headers });
    if (!session?.user?.id) throw createError({ statusCode: 401 });

    const { cuid, id } = getRouterParams(event);

    try {
      const project = await requireOwnedProject(session.user.id, cuid as string);

      const snapshot = await getTrackedKeywordSnapshot(
        project.id,
        projectDomain(project.rootUrl),
        id as string,
      );
      if (!snapshot) throw createError({ statusCode: 404 });

      return snapshot;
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
