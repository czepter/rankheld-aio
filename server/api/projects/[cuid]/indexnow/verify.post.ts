import { createError, defineEventHandler, getRouterParams } from "h3";

import { verifyHosts } from "#server/services/indexnow/key";
import { handleServiceError } from "#server/utils/service-error-http";
import { auth } from "#server/utils/auth";

/** Fetches the key file from the bare and the `www` host. */
export default defineEventHandler(async (event) => {
  const session = await auth.api.getSession({ headers: event.headers });
  if (!session?.user?.id) throw createError({ statusCode: 401 });

  const { cuid } = getRouterParams(event);

  try {
    return await verifyHosts(session.user.id, cuid as string);
  } catch (error) {
    handleServiceError(error);
  }
});
