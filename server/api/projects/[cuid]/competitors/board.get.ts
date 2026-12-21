import { createError, defineEventHandler, getRouterParams } from "h3";

import { requireProjectAccess } from "#server/services/projects/access";
import { buildCompetitorBoard } from "#server/services/serp/competitor-board";
import { getProjectPerformanceRequestFilters } from "#server/utils/project-performance-filters";
import { handleServiceError } from "#server/utils/service-error-http";
import { auth } from "#server/utils/auth";

export default defineEventHandler(async (event) => {
  const session = await auth.api.getSession({ headers: event.headers });
  if (!session?.user?.id) throw createError({ statusCode: 401 });

  const { cuid } = getRouterParams(event);

  try {
    const project = await requireProjectAccess(
      session.user.id,
      cuid as string,
      "project.read",
    );
    // Same date-range contract as every GSC and SERP page: the page reuses
    // AppPrototypeDateRangeFilter and this parser rather than owning a second,
    // competitors-only time picker.
    const { startDate, endDate, compare } =
      getProjectPerformanceRequestFilters(event);

    return await buildCompetitorBoard(project.id, project.rootUrl ?? "", {
      startDate,
      endDate,
      compare,
    });
  } catch (error) {
    handleServiceError(error);
  }
});
