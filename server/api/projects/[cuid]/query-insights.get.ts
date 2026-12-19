import { getSearchPerformanceQueryInsights } from "#server/services/performance/search-performance-insights";
import { parseSearchPerformanceSource } from "#server/utils/search-performance-source";
import { handleServiceError } from "#server/utils/service-error-http";
import { auth } from "#server/utils/auth";
import { getProjectPerformanceRequestFilters } from "#server/utils/project-performance-filters";

export default defineEventHandler(async (event) => {
  const session = await auth.api.getSession({ headers: event.headers });
  const filters = getProjectPerformanceRequestFilters(event);

  if (!session?.user?.id) {
    throw createError({ statusCode: 401 });
  }

  const { cuid } = getRouterParams(event);

  try {
    return await getSearchPerformanceQueryInsights(
      session.user.id,
      cuid as string,
      filters,
      parseSearchPerformanceSource(getQuery(event).source),
    );
  } catch (error) {
    handleServiceError(error);
  }
});
