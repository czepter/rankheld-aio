import { getProjectDailyDetails } from "#server/services/performance/daily-details";
import { ServiceError } from "#server/services/errors";
import { auth } from "#server/utils/auth";
import { getProjectPerformanceRequestFilters } from "#server/utils/project-performance-filters";

export default defineEventHandler(async (event) => {
  const session = await auth.api.getSession({ headers: event.headers });

  if (!session?.user?.id) {
    throw createError({ statusCode: 401 });
  }

  const query = getQuery(event);
  const selectedDate = Array.isArray(query.date) ? query.date[0] : query.date;
  const filters = getProjectPerformanceRequestFilters(event);
  const { cuid } = getRouterParams(event);

  try {
    return await getProjectDailyDetails(
      session.user.id,
      cuid as string,
      filters,
      selectedDate,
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
