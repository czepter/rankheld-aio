import { createError, defineEventHandler, getRouterParams, readBody } from "h3";

import { getDomainOverview } from "#server/services/research/domain";
import { auth } from "#server/utils/auth";
import { domainOverviewBodySchema } from "#server/utils/domain-research-body";
import { handleServiceError } from "#server/utils/service-error-http";

/** Totals of the target's host with all its subdomains. `maxCostUsd` is the `maxUsd` of the estimate the user confirmed. */
export default defineEventHandler(async (event) => {
  const session = await auth.api.getSession({ headers: event.headers });
  if (!session?.user?.id) throw createError({ statusCode: 401 });
  const { cuid } = getRouterParams(event);
  const body = domainOverviewBodySchema.safeParse(await readBody(event));
  if (!body.success) {
    throw createError({ statusCode: 400, statusMessage: "Invalid body" });
  }
  const { maxCostUsd, confirmed, ...input } = body.data;
  try {
    return await getDomainOverview(session.user.id, cuid as string, input, {
      maxCostUsd,
      confirmed,
    });
  } catch (error) {
    handleServiceError(error);
  }
});
