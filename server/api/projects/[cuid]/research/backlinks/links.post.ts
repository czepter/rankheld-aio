import { createError, defineEventHandler, getRouterParams, readBody } from "h3";

import { listBacklinks } from "#server/services/research/backlink-tables";
import { auth } from "#server/utils/auth";
import { backlinkLinksBodySchema } from "#server/utils/backlink-tables-body";
import { handleServiceError } from "#server/utils/service-error-http";

/** One page of the links to a target, sorted, filtered and paged at the provider. `maxCostUsd` is the `maxUsd` of the estimate the user confirmed; nothing is sent above it. */
export default defineEventHandler(async (event) => {
  const session = await auth.api.getSession({ headers: event.headers });
  if (!session?.user?.id) throw createError({ statusCode: 401 });
  const { cuid } = getRouterParams(event);
  const body = backlinkLinksBodySchema.safeParse(await readBody(event));
  if (!body.success) {
    throw createError({ statusCode: 400, statusMessage: "Invalid body" });
  }
  try {
    const { maxCostUsd, confirmed, ...input } = body.data;
    return await listBacklinks(session.user.id, cuid as string, input, {
      maxCostUsd,
      confirmed,
    });
  } catch (error) {
    handleServiceError(error);
  }
});
