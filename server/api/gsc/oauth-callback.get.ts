import { getQuery, sendRedirect } from "h3";

import { completeGscOauth } from "#server/services/gsc/oauth-callback";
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

/**
 * Where a cancelled or failed Google sign-in lands. A state with a valid
 * signature names the project the user was connecting, also once it expired,
 * so the dashboard can offer to try again for it; a forged state is ignored.
 */
function errorPath(error: string, state: unknown) {
  const params = new URLSearchParams({ gsc: error });
  const target = readOAuthStateTarget(state, "gsc");
  if (target) {
    params.set("project", target.projectCuid);
    if (target.onboarding) params.set("onboarding", "1");
    if (target.returnTo === "settings-syncs") {
      params.set("returnTo", target.returnTo);
    }
  }
  return `/dashboard?${params.toString()}`;
}

export default defineEventHandler(async (event) => {
  const { code, state, error } = getQuery(event);
  // The language comes from the signed state only; without one it is German.
  const locale = readOAuthStateLocale(state, "gsc");
  const appRedirect = (path: string) => oauthReturnUrl(path, locale);
  // Taken on every return, so the cookie never outlives the sign-in.
  const nonce = takeOAuthNonce(event, "gsc");

  const session = await auth.api.getSession({ headers: event.headers });
  if (!session?.user?.id) {
    return sendRedirect(event, appRedirect("/login?gsc=auth-required"));
  }

  if (typeof error === "string" && error) {
    return sendRedirect(event, appRedirect(errorPath(error, state)));
  }
  if (typeof code !== "string" || typeof state !== "string") {
    throw createError({
      statusCode: 400,
      message: "Missing OAuth code or state",
    });
  }
  // Expired, or started in another browser or tab: nothing is connected.
  if (!oauthStateMatchesNonce(state, "gsc", nonce)) {
    return sendRedirect(
      event,
      appRedirect(errorPath("sign_in_expired", state)),
    );
  }

  try {
    const result = await completeGscOauth(
      session.user.id,
      state,
      code,
      session.user.email,
    );

    if (result.kind === "missing-refresh-token") {
      const missingRefreshPath =
        result.returnTo === "settings-syncs"
          ? `/project/${result.projectCuid}/settings/search-console?gsc=missing-refresh-token`
          : `/project/${result.projectCuid}?gsc=missing-refresh-token`;
      return sendRedirect(event, appRedirect(missingRefreshPath));
    }

    return sendRedirect(
      event,
      appRedirect(
        `/project/${result.projectCuid}/gsc-select?connectionId=${result.connectionId}${
          result.onboarding ? "&onboarding=1" : ""
        }${result.returnTo ? `&returnTo=${encodeURIComponent(result.returnTo)}` : ""}`,
      ),
    );
  } catch (error_) {
    handleServiceError(error_);
  }
});
