import { createError, getQuery, getRouterParams } from "h3";

import { listConnectionSites } from "#server/services/analytics/connect";
import { handleServiceError } from "#server/utils/service-error-http";
import { auth } from "#server/utils/auth";
import { ANALYTICS_PROVIDER_IDS } from "~~/shared/utils/analytics-sources";

/**
 * The sites a connection can read. `?provider=` names the source; without it
 * the connection is a Google one.
 */
export default defineEventHandler(async (event) => {
  const session = await auth.api.getSession({ headers: event.headers });
  if (!session?.user?.id) {
    throw createError({ statusCode: 401 });
  }

  const connectionId = Number(getRouterParams(event).id);
  if (!Number.isInteger(connectionId)) {
    throw createError({ statusCode: 400, message: "Invalid connection id" });
  }

  const asked = getQuery(event).provider ?? "google";
  const provider = ANALYTICS_PROVIDER_IDS.find((id) => id === asked);
  if (!provider) {
    throw createError({ statusCode: 400, message: "Unknown provider" });
  }

  try {
    return await listConnectionSites(session.user.id, connectionId, provider);
  } catch (error) {
    handleServiceError(error);
  }
});
