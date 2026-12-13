import { createError, getQuery, getRouterParams } from "h3";

import { listAnalyticsSyncEvents } from "#server/services/analytics/read";
import { auth } from "#server/utils/auth";
import { eventsQuerySchema } from "#server/utils/ga-input";
import { handleServiceError } from "#server/utils/service-error-http";

/** The finished analytics syncs of a project, newest first. */
export default defineEventHandler(async (event) => {
  const session = await auth.api.getSession({ headers: event.headers });
  if (!session?.user?.id) throw createError({ statusCode: 401 });

  const { cuid } = getRouterParams(event) as { cuid: string };
  const query = eventsQuerySchema.safeParse(getQuery(event));
  if (!query.success) {
    throw createError({ statusCode: 400, statusMessage: "Invalid query" });
  }

  try {
    return await listAnalyticsSyncEvents(session.user.id, cuid, query.data);
  } catch (error) {
    handleServiceError(error);
  }
});
