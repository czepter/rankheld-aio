import { createError, getQuery, sendRedirect } from "h3";

import { startGscOauth } from "#server/services/gsc/oauth-start";
import { handleServiceError } from "#server/utils/service-error-http";
import { auth } from "#server/utils/auth";
import {
  createOAuthNonce,
  setOAuthNonceCookie,
} from "#server/utils/oauth-nonce";
import { parseOAuthLocale } from "~~/shared/utils/oauth-locale";

export default defineEventHandler(async (event) => {
  const session = await auth.api.getSession({ headers: event.headers });
  if (!session?.user?.id) {
    throw createError({ statusCode: 401 });
  }

  const { projectCuid, onboarding, returnTo, selectAccount, locale } =
    getQuery(event);
  if (typeof projectCuid !== "string" || !projectCuid) {
    throw createError({ statusCode: 400, message: "projectCuid is required" });
  }
  const isOnboarding = onboarding === "1";
  const safeReturnTo =
    returnTo === "settings-syncs" ? "settings-syncs" : undefined;

  const nonce = createOAuthNonce();
  try {
    const url = await startGscOauth(session.user.id, projectCuid, {
      onboarding: isOnboarding,
      returnTo: safeReturnTo,
      selectAccount: selectAccount === "1",
      locale: parseOAuthLocale(locale),
      nonce,
    });
    setOAuthNonceCookie(event, "gsc", nonce);
    return sendRedirect(event, url);
  } catch (error) {
    handleServiceError(error);
  }
});
