import { createError, defineEventHandler, getRouterParams } from "h3";

import { getProjectPagesTechnicalOverview } from "#server/services/performance/pages-list";
import { getProjectPerformanceRequestFilters } from "#server/utils/project-performance-filters";
import { handleServiceError } from "#server/utils/service-error-http";
import { auth } from "#server/utils/auth";

export default defineEventHandler(async (event) => {
  const session = await auth.api.getSession({ headers: event.headers });
  if (!session?.user?.id) throw createError({ statusCode: 401 });

  const { cuid } = getRouterParams(event);

  try {
    return await getProjectPagesTechnicalOverview(
      session.user.id,
      cuid as string,
      getProjectPerformanceRequestFilters(event),
    );
  } catch (error) {
    handleServiceError(error);
  }
});
