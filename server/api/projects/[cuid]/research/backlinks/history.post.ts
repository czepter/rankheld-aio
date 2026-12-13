import { createError, defineEventHandler, getRouterParams, readBody } from "h3";

import { getBacklinkHistory } from "#server/services/research/backlinks";
import { auth } from "#server/utils/auth";
import { backlinkHistoryBodySchema } from "#server/utils/backlinks-body";
import { handleServiceError } from "#server/utils/service-error-http";

/** The monthly points of a domain. A folder or a single address answers 400 `scope_not_supported` without a provider call. */
export default defineEventHandler(async (event) => {
  const session = await auth.api.getSession({ headers: event.headers });
  if (!session?.user?.id) throw createError({ statusCode: 401 });
  const { cuid } = getRouterParams(event);
  const body = backlinkHistoryBodySchema.safeParse(await readBody(event));
  if (!body.success) {
    throw createError({ statusCode: 400, statusMessage: "Invalid body" });
  }
  try {
    const { maxCostUsd, confirmed, ...input } = body.data;
    return await getBacklinkHistory(session.user.id, cuid as string, input, {
      maxCostUsd,
      confirmed,
    });
  } catch (error) {
    handleServiceError(error);
  }
});
