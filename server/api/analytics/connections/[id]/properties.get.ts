import { createError, getRouterParams } from "h3";

import { listGaConnectionProperties } from "#server/services/analytics/connect";
import { handleServiceError } from "#server/utils/service-error-http";
import { auth } from "#server/utils/auth";

/** The analytics properties the connection's Google account can read. */
export default defineEventHandler(async (event) => {
  const session = await auth.api.getSession({ headers: event.headers });
  if (!session?.user?.id) {
    throw createError({ statusCode: 401 });
  }

  const connectionId = Number(getRouterParams(event).id);
  if (!Number.isInteger(connectionId)) {
    throw createError({ statusCode: 400, message: "Invalid connection id" });
  }

  try {
    return await listGaConnectionProperties(session.user.id, connectionId);
  } catch (error) {
    handleServiceError(error);
  }
});
