import { createError, getQuery, getRouterParams } from "h3";

import { getProjectSearchOpportunities } from "#server/services/performance/search-opportunities";
import { auth } from "#server/utils/auth";
import { pageOpportunitiesQuerySchema } from "#server/utils/search-opportunities-input";
import { handleServiceError } from "#server/utils/service-error-http";

/**
 * Pages ranked by demand, business value and reachability (RANKH-66). Reads
 * the table the nightly job fills; nothing is computed on request.
 */
export default defineEventHandler(async (event) => {
  const session = await auth.api.getSession({ headers: event.headers });
  if (!session?.user?.id) throw createError({ statusCode: 401 });

  const { cuid } = getRouterParams(event) as { cuid: string };
  const query = pageOpportunitiesQuerySchema.safeParse(getQuery(event));
  if (!query.success) {
    throw createError({
      statusCode: 400,
      statusMessage: "Invalid query",
      data: query.error.flatten(),
    });
  }

  try {
    return await getProjectSearchOpportunities(session.user.id, cuid, {
      limit: query.data.limit,
      offset: query.data.offset,
      valueMissingOnly: query.data.valueMissing,
    });
  } catch (error) {
    handleServiceError(error);
  }
});
