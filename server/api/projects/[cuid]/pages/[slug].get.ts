import { getProjectPageDetail } from "#server/services/performance/page-detail";
import { handleServiceError } from "#server/utils/service-error-http";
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
    handleServiceError(error);
  }
});
