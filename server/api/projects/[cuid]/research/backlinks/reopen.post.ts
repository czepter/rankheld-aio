import { createError, defineEventHandler, getRouterParams, readBody } from "h3";

import { reopenBacklinkOverview } from "#server/services/research/backlinks";
import { auth } from "#server/utils/auth";
import { backlinkReopenBodySchema } from "#server/utils/backlinks-body";
import { handleServiceError } from "#server/utils/service-error-http";

/** Reopens a paid search from the cache. Never calls the provider and never pays: a part that has expired is listed in `missing`. */
export default defineEventHandler(async (event) => {
  const session = await auth.api.getSession({ headers: event.headers });
  if (!session?.user?.id) throw createError({ statusCode: 401 });
  const { cuid } = getRouterParams(event);
  const body = backlinkReopenBodySchema.safeParse(await readBody(event));
  if (!body.success) {
    throw createError({ statusCode: 400, statusMessage: "Invalid body" });
  }
  try {
    return await reopenBacklinkOverview(
      session.user.id,
      cuid as string,
      body.data,
    );
  } catch (error) {
    handleServiceError(error);
  }
});
