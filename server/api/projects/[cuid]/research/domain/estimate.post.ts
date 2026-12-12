import { createError, defineEventHandler, getRouterParams, readBody } from "h3";

import { estimateDomainRequest } from "#server/services/research/domain";
import { auth } from "#server/utils/auth";
import { domainEstimateBodySchema } from "#server/utils/domain-research-body";
import { handleServiceError } from "#server/utils/service-error-http";

/** What a request would cost. No provider call, no write. 0 and `cached` when the cache would answer. */
export default defineEventHandler(async (event) => {
  const session = await auth.api.getSession({ headers: event.headers });
  if (!session?.user?.id) throw createError({ statusCode: 401 });
  const { cuid } = getRouterParams(event);
  const body = domainEstimateBodySchema.safeParse(await readBody(event));
  if (!body.success) {
    throw createError({ statusCode: 400, statusMessage: "Invalid body" });
  }
  try {
    return await estimateDomainRequest(
      session.user.id,
      cuid as string,
      body.data,
    );
  } catch (error) {
    handleServiceError(error);
  }
});
