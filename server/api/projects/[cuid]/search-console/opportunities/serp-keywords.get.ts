import { createError, getQuery, getRouterParams } from "h3";

import { getProjectSerpOpportunities } from "#server/services/performance/serp-opportunities";
import { auth } from "#server/utils/auth";
import { serpOpportunitiesListingSchema } from "#server/utils/serp-opportunities-input";
import { handleServiceError } from "#server/utils/service-error-http";

/** The "SERP-Keywords" tab of Striking Distance: tracked keywords on position 4 to 20. */
export default defineEventHandler(async (event) => {
  const session = await auth.api.getSession({ headers: event.headers });
  if (!session?.user?.id) {
    throw createError({ statusCode: 401 });
  }

  const listing = serpOpportunitiesListingSchema.safeParse(getQuery(event));
  if (!listing.success) {
    throw createError({
      statusCode: 400,
      statusMessage: "Invalid query",
      data: listing.error.flatten(),
    });
  }

  const { cuid } = getRouterParams(event);

  try {
    return await getProjectSerpOpportunities(
      session.user.id,
      cuid as string,
      listing.data,
    );
  } catch (error) {
    handleServiceError(error);
  }
});
