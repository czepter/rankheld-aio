import { createError, defineEventHandler, getRouterParams } from "h3";

import { requireProjectAccess } from "#server/services/projects/access";
import { projectDomain } from "#server/services/serp/constants";
import { getTrackedKeywordSnapshot } from "#server/services/serp/snapshot";
import { handleServiceError } from "#server/utils/service-error-http";
import { auth } from "#server/utils/auth";
import type { SerpSnapshot } from "~~/shared/types/serp-rankings";

export default defineEventHandler(async (event): Promise<SerpSnapshot> => {
  const session = await auth.api.getSession({ headers: event.headers });
  if (!session?.user?.id) throw createError({ statusCode: 401 });

  const { cuid, id } = getRouterParams(event);

  try {
    const project = await requireProjectAccess(
      session.user.id,
      cuid as string,
      "project.read",
    );

    const snapshot = await getTrackedKeywordSnapshot(
      project.id,
      projectDomain(project.rootUrl),
      id as string,
    );
    if (!snapshot) throw createError({ statusCode: 404 });

    return snapshot;
  } catch (error) {
    handleServiceError(error);
  }
});
