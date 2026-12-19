import { createError, defineEventHandler, getRouterParams } from "h3";

import { queueBingManualSync } from "#server/services/bing/sync-overview";
import { auth } from "#server/utils/auth";
import { handleServiceError } from "#server/utils/service-error-http";

/** Queues a Bing sync now. 409 while the connection needs a reconnect or a sync is running. */
export default defineEventHandler(async (event) => {
  const session = await auth.api.getSession({ headers: event.headers });
  if (!session?.user?.id) throw createError({ statusCode: 401 });

  const { cuid } = getRouterParams(event) as { cuid: string };
  try {
    return await queueBingManualSync(session.user.id, cuid);
  } catch (error) {
    handleServiceError(error);
  }
});
