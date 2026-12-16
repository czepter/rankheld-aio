import { createError, defineEventHandler, getRouterParams, readBody } from "h3";

import { estimateComparisonBacklinks } from "#server/services/page-comparison/backlinks";
import { auth } from "#server/utils/auth";
import { handleServiceError } from "#server/utils/service-error-http";
import { pageComparisonBacklinksEstimateBodySchema } from "~~/shared/utils/page-comparison-input";

/** What reading the backlinks of the pages would cost. No provider call, no write. */
export default defineEventHandler(async (event) => {
  const session = await auth.api.getSession({ headers: event.headers });
  if (!session?.user?.id) throw createError({ statusCode: 401 });
  const { cuid, comparisonId } = getRouterParams(event);

  const body = pageComparisonBacklinksEstimateBodySchema.safeParse(
    await readBody(event),
  );
  if (!body.success) {
    throw createError({ statusCode: 400, statusMessage: "Invalid body" });
  }

  try {
    return await estimateComparisonBacklinks(
      session.user.id,
      cuid as string,
      comparisonId as string,
      body.data,
    );
  } catch (error) {
    handleServiceError(error);
  }
});
