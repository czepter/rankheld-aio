import { createError, defineEventHandler, getRouterParams } from "h3";

import { getBingSyncOverview } from "#server/services/bing/sync-overview";
import { auth } from "#server/utils/auth";
import { handleServiceError } from "#server/utils/service-error-http";

/** Site state, newest run per dataset, recent runs and the Bing sync log. */
export default defineEventHandler(async (event) => {
  const session = await auth.api.getSession({ headers: event.headers });
  if (!session?.user?.id) throw createError({ statusCode: 401 });

  const { cuid } = getRouterParams(event) as { cuid: string };
  try {
    return await getBingSyncOverview(session.user.id, cuid);
  } catch (error) {
    handleServiceError(error);
  }
});
