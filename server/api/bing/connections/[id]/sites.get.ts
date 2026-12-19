import { createError, getQuery, getRouterParams } from "h3";

import { listBingConnectionSites } from "#server/services/bing/connections";
import { auth } from "#server/utils/auth";
import { handleServiceError } from "#server/utils/service-error-http";

export default defineEventHandler(async (event) => {
  const session = await auth.api.getSession({ headers: event.headers });
  if (!session?.user?.id) {
    throw createError({ statusCode: 401 });
  }

  const { id } = getRouterParams(event);
  const connectionId = Number(id);
  if (!Number.isInteger(connectionId) || connectionId <= 0) {
    throw createError({ statusCode: 400, message: "Invalid connection id" });
  }

  const { projectCuid } = getQuery(event);

  try {
    return await listBingConnectionSites(
      session.user.id,
      connectionId,
      typeof projectCuid === "string" && projectCuid ? projectCuid : undefined,
    );
  } catch (error) {
    handleServiceError(error);
  }
});
