import { createError, defineEventHandler, getRouterParams, readBody } from "h3";

import { runCompetitorDiscovery } from "#server/services/research/competitor-discovery";
import { auth } from "#server/utils/auth";
import { discoveryBodySchema } from "#server/utils/competitor-research-body";
import { handleServiceError } from "#server/utils/service-error-http";

/** Finds the domains that rank for a list of keywords. Paid; `maxCostUsd` is the ceiling the caller agreed to. */
export default defineEventHandler(async (event) => {
  const session = await auth.api.getSession({ headers: event.headers });
  if (!session?.user?.id) throw createError({ statusCode: 401 });
  const { cuid } = getRouterParams(event);
  const body = discoveryBodySchema.safeParse(await readBody(event));
  if (!body.success) {
    throw createError({ statusCode: 400, statusMessage: "Invalid body" });
  }
  const { maxCostUsd, ...input } = body.data;
  try {
    return await runCompetitorDiscovery(
      session.user.id,
      cuid as string,
      input,
      {
        maxCostUsd,
      },
    );
  } catch (error) {
    handleServiceError(error);
  }
});
