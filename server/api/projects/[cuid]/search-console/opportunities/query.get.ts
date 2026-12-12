import { createError, getQuery, getRouterParams } from "h3";

import { getStrikingDistanceQueryDetail } from "#server/services/performance/striking-distance";
import { handleServiceError } from "#server/utils/service-error-http";
import { auth } from "#server/utils/auth";
import {
  getStrikingDistanceRequestFilters,
  strikingDistanceQueryDetailSchema,
} from "#server/utils/striking-distance-filters";

/**
 * The panel of one striking-distance query (RANKH-66b). The query text is a
 * query parameter, not a path segment: it may hold slashes, `#` or `%`.
 */
export default defineEventHandler(async (event) => {
  const session = await auth.api.getSession({ headers: event.headers });
  if (!session?.user?.id) {
    throw createError({ statusCode: 401 });
  }

  const input = strikingDistanceQueryDetailSchema.safeParse(getQuery(event));
  if (!input.success) {
    throw createError({
      statusCode: 400,
      statusMessage: "Invalid query",
      data: input.error.flatten(),
    });
  }

  const { cuid } = getRouterParams(event);

  try {
    return await getStrikingDistanceQueryDetail(
      session.user.id,
      cuid as string,
      input.data.query,
      getStrikingDistanceRequestFilters(event),
    );
  } catch (error) {
    handleServiceError(error);
  }
});
