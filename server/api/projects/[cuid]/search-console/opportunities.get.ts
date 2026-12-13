import { createError, getQuery, getRouterParams } from "h3";

import { getProjectStrikingDistance } from "#server/services/performance/striking-distance";
import { handleServiceError } from "#server/utils/service-error-http";
import { auth } from "#server/utils/auth";
import {
  getStrikingDistanceRequestFilters,
  strikingDistanceListingSchema,
} from "#server/utils/striking-distance-filters";

export default defineEventHandler(async (event) => {
  const session = await auth.api.getSession({ headers: event.headers });
  if (!session?.user?.id) {
    throw createError({ statusCode: 401 });
  }

  const listing = strikingDistanceListingSchema.safeParse(getQuery(event));
  if (!listing.success) {
    throw createError({
      statusCode: 400,
      statusMessage: "Invalid query",
      data: listing.error.flatten(),
    });
  }

  const { cuid } = getRouterParams(event);

  try {
    return await getProjectStrikingDistance(session.user.id, cuid as string, {
      ...getStrikingDistanceRequestFilters(event),
      ...listing.data,
    });
  } catch (error) {
    handleServiceError(error);
  }
});
