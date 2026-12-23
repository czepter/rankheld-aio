import { createError, getQuery, sendRedirect } from "h3";

import { startGaOauth } from "#server/services/analytics/connect";
import { analyticsRefusedPath } from "#server/utils/analytics-refused";
import { handleServiceError } from "#server/utils/service-error-http";
import { auth } from "#server/utils/auth";

/** Starts the separate Google Analytics consent (read-only analytics scope). */
export default defineEventHandler(async (event) => {
  const session = await auth.api.getSession({ headers: event.headers });
  if (!session?.user?.id) {
    throw createError({ statusCode: 401 });
  }

  const { projectCuid } = getQuery(event);
  if (typeof projectCuid !== "string" || !projectCuid) {
    throw createError({ statusCode: 400, message: "projectCuid is required" });
  }

  try {
    const url = await startGaOauth(session.user.id, projectCuid, {
      returnTo: "settings-integrations",
    });
    return sendRedirect(event, url);
  } catch (error) {
    const refused = analyticsRefusedPath(error);
    if (refused) return sendRedirect(event, refused);
    handleServiceError(error);
  }
});
