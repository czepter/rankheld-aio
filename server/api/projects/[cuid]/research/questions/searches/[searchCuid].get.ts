import { createError, defineEventHandler, getRouterParams } from "h3";

import { listPaaLookups } from "#server/services/serp/paa-lookups";
import { auth } from "#server/utils/auth";
import { routeId } from "#server/utils/competitor-research-body";
import { handleServiceError } from "#server/utils/service-error-http";

/** Reopens a stored lookup from the cache. A read never pays. */
export default defineEventHandler(async (event) => {
  const session = await auth.api.getSession({ headers: event.headers });
  if (!session?.user?.id) throw createError({ statusCode: 401 });
  const { cuid, searchCuid } = getRouterParams(event);
  try {
    return await listPaaLookups({
      userId: session.user.id,
      projectCuid: routeId(cuid),
      searchCuid: routeId(searchCuid),
      limit: 1,
    });
  } catch (error) {
    handleServiceError(error);
  }
});
