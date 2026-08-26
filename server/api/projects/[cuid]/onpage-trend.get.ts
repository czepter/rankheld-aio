import { getProjectOnpageTrend } from "#server/services/performance/onpage-trend";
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
    return await getProjectOnpageTrend(
      session.user.id,
      cuid as string,
      filters,
    );
  } catch (error) {
    handleServiceError(error);
  }
});
