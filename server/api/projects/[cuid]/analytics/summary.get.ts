import { createError, getQuery, getRouterParams } from "h3";

import { getAnalyticsSummary } from "#server/services/analytics/read";
import { handleServiceError } from "#server/utils/service-error-http";
import { auth } from "#server/utils/auth";
import { summaryQuerySchema } from "#server/utils/ga-input";

/** The dashboard card "Organische Besucher"; reads the archive only. */
export default defineEventHandler(async (event) => {
  const session = await auth.api.getSession({ headers: event.headers });
  if (!session?.user?.id) throw createError({ statusCode: 401 });

  const { cuid } = getRouterParams(event) as { cuid: string };
  const query = summaryQuerySchema.safeParse(getQuery(event));
  if (!query.success) {
    throw createError({ statusCode: 400, statusMessage: "Invalid query" });
  }

  try {
    return await getAnalyticsSummary(
      session.user.id,
      cuid,
      new Date(),
      query.data.days,
    );
  } catch (error) {
    handleServiceError(error);
  }
});
