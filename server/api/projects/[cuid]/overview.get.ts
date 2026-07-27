import { getProjectOverview } from "#server/services/performance/overview";
import { ServiceError } from "#server/services/errors";
import { auth } from "#server/utils/auth";
import { getProjectPerformanceRequestFilters } from "#server/utils/project-performance-filters";

export default defineEventHandler(async (event) => {
  const session = await auth.api.getSession({
    headers: event.headers,
  });
  const filters = getProjectPerformanceRequestFilters(event);

  if (!session?.user?.id) throw createError({ statusCode: 401 });

  const { cuid } = getRouterParams(event);

  try {
    return await getProjectOverview(
      session.user.id,
      cuid as string,
      filters,
    );
  } catch (error) {
    if (error instanceof ServiceError) {
      throw createError({ statusCode: error.statusCode });
    }
    throw error;
  }
});
