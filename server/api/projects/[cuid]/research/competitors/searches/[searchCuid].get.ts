import { createError, defineEventHandler, getRouterParams } from "h3";

import { openCompetitorDiscovery } from "#server/services/research/competitor-discovery";
import { auth } from "#server/utils/auth";
import { routeId } from "#server/utils/competitor-research-body";
import { handleServiceError } from "#server/utils/service-error-http";

/** Reopens a competitor search from the cache. A read never pays: an expired answer comes back with the price of searching again. */
export default defineEventHandler(async (event) => {
  const session = await auth.api.getSession({ headers: event.headers });
  if (!session?.user?.id) throw createError({ statusCode: 401 });
  const { cuid, searchCuid } = getRouterParams(event);
  try {
    return await openCompetitorDiscovery(
      session.user.id,
      routeId(cuid),
      routeId(searchCuid),
    );
  } catch (error) {
    handleServiceError(error);
  }
});
