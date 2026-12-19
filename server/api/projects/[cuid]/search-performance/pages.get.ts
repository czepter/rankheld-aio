import { getSearchPerformancePages } from "#server/services/search-performance/pages";
import { auth } from "#server/utils/auth";
import { normalizeProjectPageHttpStatusFilter } from "#server/utils/project-pages";
import { getProjectPerformanceRequestFilters } from "#server/utils/project-performance-filters";
import { getSearchPerformanceSource } from "#server/utils/search-performance-source-input";
import { handleServiceError } from "#server/utils/service-error-http";

export default defineEventHandler(async (event) => {
  const session = await auth.api.getSession({ headers: event.headers });
  const query = getQuery(event);
  const filters = getProjectPerformanceRequestFilters(event);
  const httpStatusFilter = normalizeProjectPageHttpStatusFilter(
    query.httpStatus,
  );

  if (!session?.user?.id) throw createError({ statusCode: 401 });

  const { cuid } = getRouterParams(event);

  try {
    return await getSearchPerformancePages(
      session.user.id,
      cuid as string,
      filters,
      httpStatusFilter,
      query.mode === "all",
      getSearchPerformanceSource(event),
    );
  } catch (error) {
    handleServiceError(error);
  }
});
