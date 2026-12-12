import { createError, defineEventHandler, getRouterParams, readBody } from "h3";

import { estimateBacklinkRequest } from "#server/services/research/backlinks";
import { auth } from "#server/utils/auth";
import { backlinkEstimateBodySchema } from "#server/utils/backlinks-body";
import { handleServiceError } from "#server/utils/service-error-http";

/** What a request would cost. No provider call, no write. 0 and `cached` when the cache would answer. */
export default defineEventHandler(async (event) => {
  const session = await auth.api.getSession({ headers: event.headers });
  if (!session?.user?.id) throw createError({ statusCode: 401 });
  const { cuid } = getRouterParams(event);
  const body = backlinkEstimateBodySchema.safeParse(await readBody(event));
  if (!body.success) {
    throw createError({ statusCode: 400, statusMessage: "Invalid body" });
  }
  try {
    return await estimateBacklinkRequest(session.user.id, cuid as string, {
      ...body.data,
      target: body.data.target ?? "",
    });
  } catch (error) {
    handleServiceError(error);
  }
});
