import { getProjectPages } from "#server/services/performance/pages-list";
import { ServiceError } from "#server/services/errors";
import { auth } from "#server/utils/auth";
import { normalizeProjectPageHttpStatusFilter } from "#server/utils/project-pages";
import { getProjectPerformanceRequestFilters } from "#server/utils/project-performance-filters";

export default defineEventHandler(async (event) => {
  const session = await auth.api.getSession({ headers: event.headers });
  const query = getQuery(event);
  const filters = getProjectPerformanceRequestFilters(event);
  const httpStatusFilter = normalizeProjectPageHttpStatusFilter(
    query.httpStatus,
  );

  if (!session?.user?.id) {
    throw createError({ statusCode: 401 });
  }

  const { cuid } = getRouterParams(event);

  try {
    return await getProjectPages(
      session.user.id,
      cuid as string,
      filters,
      httpStatusFilter,
      query.mode === "all",
    );
  } catch (error) {
    if (error instanceof ServiceError) {
      throw createError(
        error.statusCode < 500
          ? { statusCode: error.statusCode, statusMessage: error.message }
          : { statusCode: error.statusCode },
      );
    }
    throw error;
  }
});
