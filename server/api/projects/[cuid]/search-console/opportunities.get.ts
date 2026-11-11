import { getProjectStrikingDistance } from "#server/services/performance/striking-distance";
import { handleServiceError } from "#server/utils/service-error-http";
import { auth } from "#server/utils/auth";
import { getStrikingDistanceRequestFilters } from "#server/utils/striking-distance-filters";

export default defineEventHandler(async (event) => {
  const session = await auth.api.getSession({ headers: event.headers });
  const filters = getStrikingDistanceRequestFilters(event);

  if (!session?.user?.id) {
    throw createError({ statusCode: 401 });
  }

  const { cuid } = getRouterParams(event);

  try {
    return await getProjectStrikingDistance(
      session.user.id,
      cuid as string,
      filters,
    );
  } catch (error) {
    handleServiceError(error);
  }
});
