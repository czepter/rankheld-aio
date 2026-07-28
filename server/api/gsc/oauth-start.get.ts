import { createError, getQuery, sendRedirect } from "h3";

import { startGscOauth } from "#server/services/gsc/oauth-start";
import { ServiceError } from "#server/services/errors";
import { auth } from "#server/utils/auth";

export default defineEventHandler(async (event) => {
  const session = await auth.api.getSession({ headers: event.headers });
  if (!session?.user?.id) {
    throw createError({ statusCode: 401 });
  }

  const { projectCuid, onboarding, returnTo } = getQuery(event);
  if (typeof projectCuid !== "string" || !projectCuid) {
    throw createError({ statusCode: 400, message: "projectCuid is required" });
  }
  const isOnboarding = onboarding === "1";
  const safeReturnTo =
    returnTo === "settings-syncs" ? "settings-syncs" : undefined;

  try {
    const url = await startGscOauth(session.user.id, projectCuid, {
      onboarding: isOnboarding,
      returnTo: safeReturnTo,
    });
    return sendRedirect(event, url);
  } catch (error) {
    if (error instanceof ServiceError) {
      throw createError({ statusCode: error.statusCode, message: error.message });
    }
    throw error;
  }
});
