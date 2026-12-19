import { createError, getQuery, sendRedirect } from "h3";

import { startBingOauth } from "#server/services/bing/oauth-start";
import { auth } from "#server/utils/auth";
import { handleServiceError } from "#server/utils/service-error-http";

export default defineEventHandler(async (event) => {
  const session = await auth.api.getSession({ headers: event.headers });
  if (!session?.user?.id) {
    throw createError({ statusCode: 401 });
  }

  const { projectCuid, returnTo } = getQuery(event);
  if (typeof projectCuid !== "string" || !projectCuid) {
    throw createError({ statusCode: 400, message: "projectCuid is required" });
  }
  const safeReturnTo = returnTo === "settings-bing" ? "settings-bing" : undefined;

  try {
    const url = await startBingOauth(session.user.id, projectCuid, {
      returnTo: safeReturnTo,
    });
    return sendRedirect(event, url);
  } catch (error) {
    handleServiceError(error);
  }
});
