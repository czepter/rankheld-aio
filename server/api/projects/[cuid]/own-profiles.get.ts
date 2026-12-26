import { createError, defineEventHandler, getQuery, getRouterParams } from "h3";

import type { OwnProfilesResponse } from "~~/shared/types/own-profiles";
import { getOwnProfileUrls } from "#server/services/projects/own-profiles";
import { getOwnProfilesWithSuggestions } from "#server/services/serp/own-profiles";
import { handleServiceError } from "#server/utils/service-error-http";
import { auth } from "#server/utils/auth";

/* `?details=1` adds stats and suggestions (settings page); without it only
   the saved list comes back (keyword detail page). */
export default defineEventHandler(
  async (event): Promise<OwnProfilesResponse | { urls: string[] }> => {
    const session = await auth.api.getSession({ headers: event.headers });
    if (!session?.user?.id) throw createError({ statusCode: 401 });

    const { cuid } = getRouterParams(event);

    try {
      return getQuery(event).details === "1"
        ? await getOwnProfilesWithSuggestions(session.user.id, cuid as string)
        : await getOwnProfileUrls(session.user.id, cuid as string);
    } catch (error) {
      handleServiceError(error);
    }
  },
);
