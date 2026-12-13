import { createError, defineEventHandler, getRouterParams, readBody } from "h3";

import { listDomainPages } from "#server/services/research/domain";
import { auth } from "#server/utils/auth";
import { domainPagesBodySchema } from "#server/utils/domain-research-body";
import { handleServiceError } from "#server/utils/service-error-http";

/** One page of the target's pages with organic traffic, sorted, filtered and paged at the provider. */
export default defineEventHandler(async (event) => {
  const session = await auth.api.getSession({ headers: event.headers });
  if (!session?.user?.id) throw createError({ statusCode: 401 });
  const { cuid } = getRouterParams(event);
  const body = domainPagesBodySchema.safeParse(await readBody(event));
  if (!body.success) {
    throw createError({ statusCode: 400, statusMessage: "Invalid body" });
  }
  const { maxCostUsd, confirmed, ...input } = body.data;
  try {
    return await listDomainPages(session.user.id, cuid as string, input, {
      maxCostUsd,
      confirmed,
    });
  } catch (error) {
    handleServiceError(error);
  }
});
