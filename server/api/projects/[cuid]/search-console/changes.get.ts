import { createError, defineEventHandler, getQuery, getRouterParams } from "h3";

import { getProjectChanges } from "#server/services/performance/changes";
import { auth } from "#server/utils/auth";
import { getProjectPerformanceRequestFilters } from "#server/utils/project-performance-filters";
import { handleServiceError } from "#server/utils/service-error-http";

export default defineEventHandler(async (event) => {
  const session = await auth.api.getSession({ headers: event.headers });
  if (!session?.user?.id) throw createError({ statusCode: 401 });

  const rawDimension = getQuery(event).dimension;
  if (rawDimension !== "query" && rawDimension !== "page") {
    throw createError({
      statusCode: 400,
      statusMessage: "dimension must be query or page",
    });
  }

  const filters = getProjectPerformanceRequestFilters(event);
  const { cuid } = getRouterParams(event);

  try {
    return await getProjectChanges(
      session.user.id,
      cuid as string,
      rawDimension,
      filters,
    );
  } catch (error) {
    handleServiceError(error);
  }
});
