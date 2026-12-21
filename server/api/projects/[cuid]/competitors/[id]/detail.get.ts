import { createError, defineEventHandler, getRouterParams } from "h3";

import { requireProjectAccess } from "#server/services/projects/access";
import { buildCompetitorDetail } from "#server/services/serp/competitor-detail";
import { getProjectPerformanceRequestFilters } from "#server/utils/project-performance-filters";
import { handleServiceError } from "#server/utils/service-error-http";
import { auth } from "#server/utils/auth";

export default defineEventHandler(async (event) => {
  const session = await auth.api.getSession({ headers: event.headers });
  if (!session?.user?.id) throw createError({ statusCode: 401 });

  const { cuid, id } = getRouterParams(event);

  try {
    const project = await requireProjectAccess(
      session.user.id,
      cuid as string,
      "project.read",
    );
    const { startDate, endDate, compare } =
      getProjectPerformanceRequestFilters(event);

    const detail = await buildCompetitorDetail(
      project.id,
      project.rootUrl ?? "",
      id as string,
      {
        startDate,
        endDate,
        compare,
      },
    );
    if (!detail) throw createError({ statusCode: 404 });

    return detail;
  } catch (error) {
    handleServiceError(error);
  }
});
