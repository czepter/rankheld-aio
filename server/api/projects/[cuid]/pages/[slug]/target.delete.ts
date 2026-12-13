import { createError, defineEventHandler, getRouterParams } from "h3";

import { removePageTarget } from "#server/services/website-check/targets";
import { auth } from "#server/utils/auth";
import { handleServiceError } from "#server/utils/service-error-http";

export default defineEventHandler(async (event) => {
  const session = await auth.api.getSession({ headers: event.headers });
  if (!session?.user?.id) throw createError({ statusCode: 401 });

  const { cuid, slug } = getRouterParams(event);

  try {
    await removePageTarget(session.user.id, cuid as string, slug as string);
    return { ok: true };
  } catch (error) {
    handleServiceError(error);
  }
});
