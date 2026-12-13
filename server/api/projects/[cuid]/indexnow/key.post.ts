import { createError, defineEventHandler, getRouterParams } from "h3";

import { createKey } from "#server/services/indexnow/key";
import { handleServiceError } from "#server/utils/service-error-http";
import { auth } from "#server/utils/auth";

/** Creates the project's key. 409 when it already has one. */
export default defineEventHandler(async (event) => {
  const session = await auth.api.getSession({ headers: event.headers });
  if (!session?.user?.id) throw createError({ statusCode: 401 });

  const { cuid } = getRouterParams(event);

  try {
    return await createKey(session.user.id, cuid as string);
  } catch (error) {
    handleServiceError(error);
  }
});
