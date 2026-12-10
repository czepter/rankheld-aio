import { getQuery, sendRedirect } from "h3";

import { completeGscOauth } from "#server/services/gsc/oauth-callback";
import { handleServiceError } from "#server/utils/service-error-http";
import { auth } from "#server/utils/auth";

function appRedirect(path: string) {
  const baseUrl = process.env.BETTER_AUTH_URL ?? "http://localhost:9999";
  return new URL(path, baseUrl).toString();
}

export default defineEventHandler(async (event) => {
  const session = await auth.api.getSession({ headers: event.headers });
  if (!session?.user?.id) {
    return sendRedirect(event, appRedirect("/login?gsc=auth-required"));
  }

  const { code, state, error } = getQuery(event);
  if (typeof error === "string" && error) {
    return sendRedirect(
      event,
      appRedirect(`/dashboard?gsc=${encodeURIComponent(error)}`),
    );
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
