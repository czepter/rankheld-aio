import { getQuery, getRouterParams } from "h3";

import { ServiceError } from "#server/services/errors";
import { listGscConnectionSites } from "#server/services/gsc/connections";
import { auth } from "#server/utils/auth";

export default defineEventHandler(async (event) => {
  const session = await auth.api.getSession({ headers: event.headers });
  if (!session?.user?.id) {
    throw createError({ statusCode: 401 });
  }

  const { id } = getRouterParams(event);
  const connectionId = Number(id);
  if (!Number.isInteger(connectionId)) {
    throw createError({ statusCode: 400, message: "Invalid connection id" });
  }

  const { projectCuid } = getQuery(event);

  try {
    return await listGscConnectionSites(
      session.user.id,
      connectionId,
      typeof projectCuid === "string" && projectCuid ? projectCuid : undefined,
    );
  } catch (error) {
    if (error instanceof ServiceError) {
      throw createError({ statusCode: error.statusCode, message: error.message });
    }
    throw error;
  }
});
