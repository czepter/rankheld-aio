import {
  assertBingReadAccess,
  getBingOverview,
} from "#server/services/bing/read";
import { auth } from "#server/utils/auth";
import { getProjectPerformanceRequestFilters } from "#server/utils/project-performance-filters";
import { handleServiceError } from "#server/utils/service-error-http";

export default defineEventHandler(async (event) => {
  const session = await auth.api.getSession({ headers: event.headers });
  if (!session?.user?.id) throw createError({ statusCode: 401 });

  const { cuid } = getRouterParams(event);
  const filters = getProjectPerformanceRequestFilters(event);

  try {
    await assertBingReadAccess(session.user.id, cuid as string);
    return await getBingOverview(session.user.id, cuid as string, filters);
  } catch (error) {
    handleServiceError(error);
  }
});
