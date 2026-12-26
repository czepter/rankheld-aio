import { createError, getQuery, sendRedirect } from "h3";

import { completeBingOauth } from "#server/services/bing/oauth-callback";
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
import { handleServiceError } from "#server/utils/service-error-http";

export default defineEventHandler(async (event) => {
  const { code, state, error } = getQuery(event);
  // The language comes from the signed state only; without one it is German.
  const locale = readOAuthStateLocale(state, "bing");
  const appRedirect = (path: string) => oauthReturnUrl(path, locale);
  // Taken on every return, so the cookie never outlives the sign-in.
  const nonce = takeOAuthNonce(event, "bing");

  const session = await auth.api.getSession({ headers: event.headers });
  if (!session?.user?.id) {
    return sendRedirect(event, appRedirect("/login?bing=auth-required"));
  }

  if (typeof error === "string" && error) {
    return sendRedirect(
      event,
      appRedirect(`/dashboard?bing=${encodeURIComponent(error)}`),
    );
  }
  // A missing state is an error, never a fallback to an unsigned flow.
  if (
    typeof code !== "string" ||
    !code ||
    typeof state !== "string" ||
    !state
  ) {
    throw createError({
      statusCode: 400,
      message: "Missing OAuth code or state",
    });
  }
  // Expired, or started in another browser or tab: nothing is connected.
  if (!oauthStateMatchesNonce(state, "bing", nonce)) {
    const target = readOAuthStateTarget(state, "bing");
    return sendRedirect(
      event,
      appRedirect(
        target
          ? `/project/${encodeURIComponent(target.projectCuid)}/settings/search-console?bing=sign-in-expired`
          : "/dashboard?bing=sign-in-expired",
      ),
    );
  }

  try {
    const result = await completeBingOauth(
      session.user.id,
      state,
      code,
      session.user.email,
    );

    if (result.kind === "missing-refresh-token") {
      return sendRedirect(
        event,
        appRedirect(
          `/project/${result.projectCuid}/settings/search-console?bing=missing-refresh-token`,
        ),
      );
    }

    return sendRedirect(
      event,
      appRedirect(
        `/project/${result.projectCuid}/bing-select?connectionId=${result.connectionId}${
          result.returnTo
            ? `&returnTo=${encodeURIComponent(result.returnTo)}`
            : ""
        }`,
      ),
    );
  } catch (error_) {
    handleServiceError(error_);
  }
});
