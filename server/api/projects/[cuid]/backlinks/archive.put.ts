import { createError, defineEventHandler, getRouterParams, readBody } from "h3";

import { setBacklinkArchive } from "#server/services/backlinks/archive";
import { auth } from "#server/utils/auth";
import { backlinkArchiveBodySchema } from "#server/utils/backlinks-body";
import { handleServiceError } from "#server/utils/service-error-http";

/**
 * Switches the archive of the project's own domain. Turning it on or up needs
 * `maxCostUsd` (the amount the user confirmed), or `confirmed: true` from a
 * caller who may not see amounts; switching down or off is free.
 */
export default defineEventHandler(async (event) => {
  const session = await auth.api.getSession({ headers: event.headers });
  if (!session?.user?.id) throw createError({ statusCode: 401 });
  const { cuid } = getRouterParams(event);
  const body = backlinkArchiveBodySchema.safeParse(await readBody(event));
  if (!body.success) {
    throw createError({ statusCode: 400, statusMessage: "Invalid body" });
  }
  try {
    return await setBacklinkArchive(session.user.id, cuid as string, body.data);
  } catch (error) {
    handleServiceError(error);
  }
});
