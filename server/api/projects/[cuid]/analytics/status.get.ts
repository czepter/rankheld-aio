import { createError, getRouterParams } from "h3";

import { getAnalyticsConnectionStatus } from "#server/services/analytics/connect";
import { handleServiceError } from "#server/utils/service-error-http";
import { auth } from "#server/utils/auth";

/** Connection, property, backfill, last sync and unmatched count for settings. */
export default defineEventHandler(async (event) => {
  const session = await auth.api.getSession({ headers: event.headers });
  if (!session?.user?.id) throw createError({ statusCode: 401 });

  const { cuid } = getRouterParams(event) as { cuid: string };
  try {
    return await getAnalyticsConnectionStatus(session.user.id, cuid);
  } catch (error) {
    handleServiceError(error);
  }
});
