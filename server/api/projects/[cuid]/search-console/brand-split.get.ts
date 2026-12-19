import { createError, defineEventHandler, getQuery, getRouterParams } from "h3";

import { getSearchPerformanceBrandSplit } from "#server/services/performance/search-performance-brand-split";
import { auth } from "#server/utils/auth";
import { getProjectPerformanceRequestFilters } from "#server/utils/project-performance-filters";
import { parseSearchPerformanceSource } from "#server/utils/search-performance-source";
import { handleServiceError } from "#server/utils/service-error-http";

export default defineEventHandler(async (event) => {
  const session = await auth.api.getSession({ headers: event.headers });
  if (!session?.user?.id) throw createError({ statusCode: 401 });

  const filters = getProjectPerformanceRequestFilters(event);
  const { cuid } = getRouterParams(event);

  try {
    return await getSearchPerformanceBrandSplit(
      session.user.id,
      cuid as string,
      filters,
      parseSearchPerformanceSource(getQuery(event).source),
    );
  } catch (error) {
    handleServiceError(error);
  }
});
