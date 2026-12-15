import { createError, defineEventHandler, getRouterParams, readBody } from "h3";

import { runComparisonBacklinks } from "#server/services/page-comparison/backlinks";
import { auth } from "#server/utils/auth";
import { handleServiceError } from "#server/utils/service-error-http";
import { pageComparisonBacklinksBodySchema } from "~~/shared/utils/page-comparison-input";

/** Reads the backlinks of the pages. `maxCostUsd` is the `maxUsd` of the estimate the user confirmed; nothing is sent above it. */
export default defineEventHandler(async (event) => {
  const session = await auth.api.getSession({ headers: event.headers });
  if (!session?.user?.id) throw createError({ statusCode: 401 });
  const { cuid, comparisonId } = getRouterParams(event);

  const body = pageComparisonBacklinksBodySchema.safeParse(
    await readBody(event),
  );
  if (!body.success) {
    throw createError({ statusCode: 400, statusMessage: "Invalid body" });
  }

  try {
    return await runComparisonBacklinks(
      session.user.id,
      cuid as string,
      comparisonId as string,
      body.data,
    );
  } catch (error) {
    handleServiceError(error);
  }
});
