import { createError, defineEventHandler, getRouterParams, readBody } from "h3";

import { estimateKeywordGap } from "#server/services/research/keyword-gap";
import { auth } from "#server/utils/auth";
import {
  gapEstimateBodySchema,
  routeId,
} from "#server/utils/competitor-research-body";
import { handleServiceError } from "#server/utils/service-error-http";

/** What a keyword gap would cost, and per domain which blocks the cache already holds. No provider call, no write. */
export default defineEventHandler(async (event) => {
  const session = await auth.api.getSession({ headers: event.headers });
  if (!session?.user?.id) throw createError({ statusCode: 401 });
  const { cuid } = getRouterParams(event);
  const body = gapEstimateBodySchema.safeParse(await readBody(event));
  if (!body.success) {
    throw createError({ statusCode: 400, statusMessage: "Invalid body" });
  }
  try {
    return await estimateKeywordGap(session.user.id, routeId(cuid), body.data);
  } catch (error) {
    handleServiceError(error);
  }
});
