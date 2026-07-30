import { getProjectQueryDetail } from "#server/services/performance/query-detail";
import { handleServiceError } from "#server/utils/service-error-http";
import { auth } from "#server/utils/auth";
import { getProjectPerformanceRequestFilters } from "#server/utils/project-performance-filters";

export default defineEventHandler(async (event) => {
  const session = await auth.api.getSession({ headers: event.headers });
  const filters = getProjectPerformanceRequestFilters(event);

  if (!session?.user?.id) {
    throw createError({ statusCode: 401 });
  }

  const { cuid, query } = getRouterParams(event);
  const keywordQueryId = query as string;

  try {
    return await getProjectQueryDetail(
      session.user.id,
      cuid as string,
      keywordQueryId,
      filters,
    );
  } catch (error) {
    handleServiceError(error);
  }
});
