import { createError, defineEventHandler, getRouterParams } from "h3";

import { getBingStatus } from "#server/services/bing/status";
import { auth } from "#server/utils/auth";
import { handleServiceError } from "#server/utils/service-error-http";

export default defineEventHandler(async (event) => {
  const session = await auth.api.getSession({ headers: event.headers });
  if (!session?.user?.id) throw createError({ statusCode: 401 });

  const { cuid } = getRouterParams(event) as { cuid: string };

  try {
    return await getBingStatus(session.user.id, cuid);
  } catch (error) {
    handleServiceError(error);
  }
});
