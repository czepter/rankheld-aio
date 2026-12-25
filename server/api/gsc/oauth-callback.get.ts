import { getQuery, sendRedirect } from "h3";

import { completeGscOauth } from "#server/services/gsc/oauth-callback";
import { handleServiceError } from "#server/utils/service-error-http";
import { auth } from "#server/utils/auth";
import { verifyOAuthState } from "#server/utils/gsc-oauth";
import { readOAuthStateLocale } from "#server/utils/google-oauth";
import { oauthReturnUrl } from "#server/utils/oauth-return";

/**
 * Where a cancelled or failed Google sign-in lands. A state that verifies
 * names the project the user was connecting, so the dashboard can offer to
 * try again for it; any other state is ignored.
 */
function errorPath(error: string, state: unknown) {
  const params = new URLSearchParams({ gsc: error });
  if (typeof state === "string" && state) {
    try {
      const verified = verifyOAuthState(state);
      params.set("project", verified.projectCuid);
      if (verified.onboarding) params.set("onboarding", "1");
      if (verified.returnTo) params.set("returnTo", verified.returnTo);
    } catch {
      // A forged or expired state carries no project.
    }
  }
  return `/dashboard?${params.toString()}`;
}

export default defineEventHandler(async (event) => {
  const { code, state, error } = getQuery(event);
  // The language comes from the signed state only; without one it is German.
  const locale = readOAuthStateLocale(state, "gsc");
  const appRedirect = (path: string) => oauthReturnUrl(path, locale);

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
