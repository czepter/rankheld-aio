import { createError, defineEventHandler, getRouterParams, readBody } from "h3";

import { estimatePaaLookup } from "#server/services/serp/paa-live";
import { auth } from "#server/utils/auth";
import { routeId } from "#server/utils/competitor-research-body";
import { paaLookupEstimateBodySchema } from "#server/utils/paa-lookup-body";
import { handleServiceError } from "#server/utils/service-error-http";

/** What a questions lookup would cost, and whether the cache already holds it. No provider call, no write. */
export default defineEventHandler(async (event) => {
  const session = await auth.api.getSession({ headers: event.headers });
  if (!session?.user?.id) throw createError({ statusCode: 401 });
  const { cuid } = getRouterParams(event);
  const body = paaLookupEstimateBodySchema.safeParse(await readBody(event));
  if (!body.success) {
    throw createError({ statusCode: 400, statusMessage: "Invalid body" });
  }
  try {
    return await estimatePaaLookup({
      userId: session.user.id,
      projectCuid: routeId(cuid),
      ...body.data,
    });
  } catch (error) {
    handleServiceError(error);
  }
});
