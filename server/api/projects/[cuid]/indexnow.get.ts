import { createError, defineEventHandler, getRouterParams } from "h3";

import { getOverview } from "#server/services/indexnow/key";
import { handleServiceError } from "#server/utils/service-error-http";
import { auth } from "#server/utils/auth";

/** The project's IndexNow key, its file, the state per host and the settings. */
export default defineEventHandler(async (event) => {
  const session = await auth.api.getSession({ headers: event.headers });
  if (!session?.user?.id) throw createError({ statusCode: 401 });

  const { cuid } = getRouterParams(event);

  try {
    return await getOverview(session.user.id, cuid as string);
  } catch (error) {
    handleServiceError(error);
  }
});
