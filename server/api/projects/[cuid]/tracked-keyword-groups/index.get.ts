import { defineEventHandler, getRouterParam } from "h3";

import { requireProjectAccess } from "#server/services/projects/access";
import { projectDomain } from "#server/services/serp/constants";
import { listTrackedKeywordGroupDtos } from "#server/services/serp/groups";
import { handleServiceError } from "#server/utils/service-error-http";
import { auth } from "#server/utils/auth";

export default defineEventHandler(async (event) => {
  const session = await auth.api.getSession({ headers: event.headers });
  if (!session?.user?.id) throw createError({ statusCode: 401 });

  const cuid = getRouterParam(event, "cuid");
  if (!cuid) throw createError({ statusCode: 404 });

  try {
    const project = await requireProjectAccess(
      session.user.id,
      cuid,
      "project.read",
    );

    const groups = await listTrackedKeywordGroupDtos(
      project.id,
      projectDomain(project.rootUrl ?? ""),
    );
    return { groups };
  } catch (error) {
    handleServiceError(error);
  }
});
