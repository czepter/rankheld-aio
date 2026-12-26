import { createError, getQuery, sendRedirect } from "h3";

import { completeGaOauth } from "#server/services/analytics/connect";
import { analyticsRefusedPath } from "#server/utils/analytics-refused";
import { handleServiceError } from "#server/utils/service-error-http";
import { auth } from "#server/utils/auth";
import {
  readOAuthStateLocale,
  readOAuthStateTarget,
} from "#server/utils/google-oauth";
import {
  oauthStateMatchesNonce,
  takeOAuthNonce,
} from "#server/utils/oauth-nonce";
import { oauthReturnUrl } from "#server/utils/oauth-return";

export default defineEventHandler(async (event) => {
  const { code, state, error } = getQuery(event);
  // The language comes from the signed state only; without one it is German.
  const locale = readOAuthStateLocale(state, "analytics");
  const appRedirect = (path: string) => oauthReturnUrl(path, locale);
  // Taken on every return, so the cookie never outlives the sign-in.
  const nonce = takeOAuthNonce(event, "analytics");

  const session = await auth.api.getSession({ headers: event.headers });
  if (!session?.user?.id) {
    return sendRedirect(event, appRedirect("/login?ga=auth-required"));
  }

  if (typeof error === "string" && error) {
    return sendRedirect(
      event,
      appRedirect(`/dashboard?ga=${encodeURIComponent(error)}`),
    );
  }
  if (typeof code !== "string" || typeof state !== "string") {
    throw createError({
      statusCode: 400,
      message: "Missing OAuth code or state",
    });
  }
  // Expired, or started in another browser or tab: nothing is connected.
  if (!oauthStateMatchesNonce(state, "analytics", nonce)) {
    const target = readOAuthStateTarget(state, "analytics");
    return sendRedirect(
      event,
      appRedirect(
        target
          ? `/project/${encodeURIComponent(target.projectCuid)}/settings/analytics?ga=sign-in-expired`
          : "/dashboard?ga=sign-in-expired",
      ),
    );
  }

  try {
    const result = await completeGaOauth(
      session.user.id,
      state,
      code,
      session.user.email,
    );
    const base = `/project/${encodeURIComponent(result.projectCuid)}/settings/analytics`;

    if (result.kind !== "connected") {
      return sendRedirect(event, appRedirect(`${base}?ga=${result.kind}`));
    }
    return sendRedirect(
      event,
      appRedirect(`${base}?ga=select&connectionId=${result.connectionId}`),
    );
  } catch (error_) {
    const refused = analyticsRefusedPath(error_);
    if (refused) return sendRedirect(event, appRedirect(refused));
    handleServiceError(error_);
  }
});
