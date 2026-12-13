import { createError, defineEventHandler, getRouterParams } from "h3";

import { estimateDomainComparison } from "#server/services/domain-metrics/compare";
import { auth } from "#server/utils/auth";
import { handleServiceError } from "#server/utils/service-error-http";

export default defineEventHandler(async (event) => {
  const session = await auth.api.getSession({ headers: event.headers });
  if (!session?.user?.id) throw createError({ statusCode: 401 });

  const { cuid } = getRouterParams(event);

  try {
    return await estimateDomainComparison(session.user.id, cuid as string);
  } catch (error) {
    handleServiceError(error);
  }
});
