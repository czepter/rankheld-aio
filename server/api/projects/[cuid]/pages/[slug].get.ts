import { getProjectPageDetail } from "#server/services/performance/page-detail";
import { ServiceError } from "#server/services/errors";
import { auth } from "#server/utils/auth";
import { getProjectPerformanceRequestFilters } from "#server/utils/project-performance-filters";

export default defineEventHandler(async (event) => {
  const session = await auth.api.getSession({ headers: event.headers });
  const filters = getProjectPerformanceRequestFilters(event);

  if (!session?.user?.id) {
    throw createError({ statusCode: 401 });
  }

  const { cuid, slug } = getRouterParams(event);

  try {
    return await getProjectPageDetail(
      session.user.id,
      cuid as string,
      slug as string,
      filters,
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
