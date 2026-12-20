import { createError, getRouterParams, readValidatedBody } from "h3";

import { disconnectProjectAnalytics } from "#server/services/analytics/connect";
import { requireProjectAccess } from "#server/services/projects/access";
import { auth } from "#server/utils/auth";
import { gaDisconnectBodySchema } from "#server/utils/ga-input";
import { handleServiceError } from "#server/utils/service-error-http";

/**
 * Disconnects Google Analytics. The body must say whether the stored days are
 * deleted: nothing is deleted without that choice.
 */
export default defineEventHandler(async (event) => {
  const session = await auth.api.getSession({ headers: event.headers });
  if (!session?.user?.id) throw createError({ statusCode: 401 });

  const { cuid } = getRouterParams(event) as { cuid: string };

  try {
    await requireProjectAccess(session.user.id, cuid, "google.connect");
  } catch (error) {
    handleServiceError(error);
  }

  const body = await readValidatedBody(event, gaDisconnectBodySchema.safeParse);
  if (!body.success) {
    throw createError({
      statusCode: 400,
      statusMessage: "Invalid body",
      data: body.error.flatten(),
    });
  }

  try {
    return await disconnectProjectAnalytics({
      userId: session.user.id,
      projectCuid: cuid,
      deleteData: body.data.deleteData,
    });
  } catch (error) {
    handleServiceError(error);
  }
});
