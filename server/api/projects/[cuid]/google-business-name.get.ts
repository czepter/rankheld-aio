import { createError, defineEventHandler, getQuery, getRouterParams } from "h3";

import { getGoogleBusinessName } from "#server/services/projects/google-business-name";
import { handleServiceError } from "#server/utils/service-error-http";
import { auth } from "#server/utils/auth";
import type { GoogleBusinessNameResponse } from "~~/shared/types/serp-blocks";

export default defineEventHandler(
  async (event): Promise<GoogleBusinessNameResponse> => {
    const session = await auth.api.getSession({ headers: event.headers });
    if (!session?.user?.id) throw createError({ statusCode: 401 });

    const { cuid } = getRouterParams(event);

    try {
      return await getGoogleBusinessName(session.user.id, cuid as string, {
        withSuggestion: getQuery(event).details === "1",
      });
    } catch (error) {
      handleServiceError(error);
    }
  },
);
