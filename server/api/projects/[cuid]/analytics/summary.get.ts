import { createError, getRouterParams } from "h3";

import { getAnalyticsSummary } from "#server/services/analytics/read";
import { handleServiceError } from "#server/utils/service-error-http";
import { auth } from "#server/utils/auth";

/** The dashboard card "Organische Besucher"; reads the archive only. */
export default defineEventHandler(async (event) => {
  const session = await auth.api.getSession({ headers: event.headers });
  if (!session?.user?.id) throw createError({ statusCode: 401 });

  const { cuid } = getRouterParams(event) as { cuid: string };
  try {
    return await getAnalyticsSummary(session.user.id, cuid);
  } catch (error) {
    handleServiceError(error);
  }
});
