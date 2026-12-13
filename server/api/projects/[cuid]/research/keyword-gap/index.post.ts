import { createError, defineEventHandler, getRouterParams, readBody } from "h3";

import { runKeywordGap } from "#server/services/research/keyword-gap";
import { auth } from "#server/utils/auth";
import { gapBodySchema, routeId } from "#server/utils/competitor-research-body";
import { handleServiceError } from "#server/utils/service-error-http";

/** Compares the own domain with up to three competitors. Paid; `maxCostUsd` is a running budget over every call of the run. */
export default defineEventHandler(async (event) => {
  const session = await auth.api.getSession({ headers: event.headers });
  if (!session?.user?.id) throw createError({ statusCode: 401 });
  const { cuid } = getRouterParams(event);
  const body = gapBodySchema.safeParse(await readBody(event));
  if (!body.success) {
    throw createError({ statusCode: 400, statusMessage: "Invalid body" });
  }
  const { maxCostUsd, confirmed, ...input } = body.data;
  try {
    return await runKeywordGap(session.user.id, routeId(cuid), input, {
      maxCostUsd,
      confirmed,
    });
  } catch (error) {
    handleServiceError(error);
  }
});
