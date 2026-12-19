import { getSearchPerformanceQueries } from "#server/services/search-performance/queries";
import { auth } from "#server/utils/auth";
import { getProjectPerformanceRequestFilters } from "#server/utils/project-performance-filters";
import { getSearchPerformanceSource } from "#server/utils/search-performance-source-input";
import { handleServiceError } from "#server/utils/service-error-http";

export default defineEventHandler(async (event) => {
  const session = await auth.api.getSession({ headers: event.headers });
  if (!session?.user?.id) throw createError({ statusCode: 401 });

  const { cuid } = getRouterParams(event);
  const filters = getProjectPerformanceRequestFilters(event);

  try {
    return await getSearchPerformanceQueries(
      session.user.id,
      cuid as string,
      filters,
      getSearchPerformanceSource(event),
    );
  } catch (error) {
    handleServiceError(error);
  }
});
