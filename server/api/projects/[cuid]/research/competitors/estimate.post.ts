import { createError, defineEventHandler, getRouterParams, readBody } from "h3";

import { estimateCompetitorDiscovery } from "#server/services/research/competitor-discovery";
import { auth } from "#server/utils/auth";
import {
  discoveryEstimateBodySchema,
  routeId,
} from "#server/utils/competitor-research-body";
import { handleServiceError } from "#server/utils/service-error-http";

/** What a competitor search would cost. No provider call, no write. 0 and `cached` when the cache would answer. */
export default defineEventHandler(async (event) => {
  const session = await auth.api.getSession({ headers: event.headers });
  if (!session?.user?.id) throw createError({ statusCode: 401 });
  const { cuid } = getRouterParams(event);
  const body = discoveryEstimateBodySchema.safeParse(await readBody(event));
  if (!body.success) {
    throw createError({ statusCode: 400, statusMessage: "Invalid body" });
  }
  try {
    return await estimateCompetitorDiscovery(
      session.user.id,
      routeId(cuid),
      body.data,
    );
  } catch (error) {
    handleServiceError(error);
  }
});
