import { createError, defineEventHandler, getQuery, getRouterParams } from "h3";

import { getBacklinkArchive } from "#server/services/backlinks/archive";
import { auth } from "#server/utils/auth";
import { handleServiceError } from "#server/utils/service-error-http";

/** The recorded backlink figures of the project's own domain (`?from=&to=`, days). Never calls the provider. */
export default defineEventHandler(async (event) => {
  const session = await auth.api.getSession({ headers: event.headers });
  if (!session?.user?.id) throw createError({ statusCode: 401 });
  const { cuid } = getRouterParams(event);
  const { from, to } = getQuery(event);
  if (
    (from !== undefined && typeof from !== "string") ||
    (to !== undefined && typeof to !== "string")
  ) {
    throw createError({ statusCode: 400, statusMessage: "Invalid range" });
  }
  try {
    return await getBacklinkArchive(session.user.id, cuid as string, {
      from,
      to,
    });
  } catch (error) {
    handleServiceError(error);
  }
});
