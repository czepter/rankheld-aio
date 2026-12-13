import { createError, defineEventHandler, getRouterParams } from "h3";

import { getBrandSplit } from "#server/services/gsc/brand";
import { auth } from "#server/utils/auth";
import { getProjectPerformanceRequestFilters } from "#server/utils/project-performance-filters";
import { handleServiceError } from "#server/utils/service-error-http";

export default defineEventHandler(async (event) => {
  const session = await auth.api.getSession({ headers: event.headers });
  if (!session?.user?.id) throw createError({ statusCode: 401 });

  const filters = getProjectPerformanceRequestFilters(event);
  const { cuid } = getRouterParams(event);

  try {
    return await getBrandSplit(session.user.id, cuid as string, filters);
  } catch (error) {
    handleServiceError(error);
  }
});
