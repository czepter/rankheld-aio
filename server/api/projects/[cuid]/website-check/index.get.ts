import { createError, defineEventHandler, getRouterParams } from "h3";

import { getLatestStates } from "#server/services/website-check/history";
import { auth } from "#server/utils/auth";
import { handleServiceError } from "#server/utils/service-error-http";

export default defineEventHandler(async (event) => {
  const session = await auth.api.getSession({ headers: event.headers });
  if (!session?.user?.id) throw createError({ statusCode: 401 });

  const { cuid } = getRouterParams(event);

  try {
    return await getLatestStates(session.user.id, cuid as string);
  } catch (error) {
    handleServiceError(error);
  }
});
