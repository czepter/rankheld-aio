import { createError, getQuery, getRouterParams } from "h3";

import { listUnmatchedLandingPages } from "#server/services/analytics/read";
import { unmatchedQuerySchema } from "#server/utils/ga-input";
import { handleServiceError } from "#server/utils/service-error-http";
import { auth } from "#server/utils/auth";

/** Landing pages without a page for a date range, most sessions first. */
export default defineEventHandler(async (event) => {
  const session = await auth.api.getSession({ headers: event.headers });
  if (!session?.user?.id) throw createError({ statusCode: 401 });

  const { cuid } = getRouterParams(event) as { cuid: string };
  const query = unmatchedQuerySchema.safeParse(getQuery(event));
  if (!query.success) {
    throw createError({
      statusCode: 400,
      statusMessage: "Invalid query",
      data: query.error.flatten(),
    });
  }

  try {
    return await listUnmatchedLandingPages(session.user.id, cuid, query.data);
  } catch (error) {
    handleServiceError(error);
  }
});
