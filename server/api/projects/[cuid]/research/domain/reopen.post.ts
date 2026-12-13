import { createError, defineEventHandler, getRouterParams, readBody } from "h3";

import { reopenDomainResearch } from "#server/services/research/domain";
import { auth } from "#server/utils/auth";
import { domainEstimateBodySchema } from "#server/utils/domain-research-body";
import { handleServiceError } from "#server/utils/service-error-http";

/**
 * Shows a stored overview or table page again, also after its cache time. The
 * body is the estimate's. Never calls the provider and never pays; 409
 * `result_expired` when the answer is not stored any more.
 */
export default defineEventHandler(async (event) => {
  const session = await auth.api.getSession({ headers: event.headers });
  if (!session?.user?.id) throw createError({ statusCode: 401 });
  const { cuid } = getRouterParams(event);
  const body = domainEstimateBodySchema.safeParse(await readBody(event));
  if (!body.success) {
    throw createError({ statusCode: 400, statusMessage: "Invalid body" });
  }
  try {
    return await reopenDomainResearch(
      session.user.id,
      cuid as string,
      body.data,
    );
  } catch (error) {
    handleServiceError(error);
  }
});
