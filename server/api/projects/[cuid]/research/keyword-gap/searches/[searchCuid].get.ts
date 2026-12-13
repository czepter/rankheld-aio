import { createError, defineEventHandler, getRouterParams } from "h3";

import { openKeywordGap } from "#server/services/research/keyword-gap";
import { auth } from "#server/utils/auth";
import { routeId } from "#server/utils/competitor-research-body";
import { handleServiceError } from "#server/utils/service-error-http";

/**
 * Reopens a keyword gap from the cache, per domain: what was paid stays
 * readable, with the incomplete domains listed. A read never pays.
 */
export default defineEventHandler(async (event) => {
  const session = await auth.api.getSession({ headers: event.headers });
  if (!session?.user?.id) throw createError({ statusCode: 401 });
  const { cuid, searchCuid } = getRouterParams(event);
  try {
    return await openKeywordGap(
      session.user.id,
      routeId(cuid),
      routeId(searchCuid),
    );
  } catch (error) {
    handleServiceError(error);
  }
});
