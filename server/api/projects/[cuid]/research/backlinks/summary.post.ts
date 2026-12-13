import { createError, defineEventHandler, getRouterParams, readBody } from "h3";

import { getBacklinkSummary } from "#server/services/research/backlinks";
import { auth } from "#server/utils/auth";
import { backlinkSummaryBodySchema } from "#server/utils/backlinks-body";
import { handleServiceError } from "#server/utils/service-error-http";

/** The figures of one target. `maxCostUsd` is the `maxUsd` of the estimate the user confirmed; nothing is sent above it. */
export default defineEventHandler(async (event) => {
  const session = await auth.api.getSession({ headers: event.headers });
  if (!session?.user?.id) throw createError({ statusCode: 401 });
  const { cuid } = getRouterParams(event);
  const body = backlinkSummaryBodySchema.safeParse(await readBody(event));
  if (!body.success) {
    throw createError({ statusCode: 400, statusMessage: "Invalid body" });
  }
  try {
    const { maxCostUsd, confirmed, ...input } = body.data;
    return await getBacklinkSummary(session.user.id, cuid as string, input, {
      maxCostUsd,
      confirmed,
    });
  } catch (error) {
    handleServiceError(error);
  }
});
