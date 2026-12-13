import { createError, getQuery, getRouterParams } from "h3";

import { getSerpOpportunityDetail } from "#server/services/performance/serp-opportunities";
import { auth } from "#server/utils/auth";
import { serpOpportunityDetailSchema } from "#server/utils/serp-opportunities-input";
import { handleServiceError } from "#server/utils/service-error-http";

/** The panel of one tracked keyword on the "SERP-Keywords" tab. */
export default defineEventHandler(async (event) => {
  const session = await auth.api.getSession({ headers: event.headers });
  if (!session?.user?.id) {
    throw createError({ statusCode: 401 });
  }

  const input = serpOpportunityDetailSchema.safeParse(getQuery(event));
  if (!input.success) {
    throw createError({
      statusCode: 400,
      statusMessage: "Invalid query",
      data: input.error.flatten(),
    });
  }

  const { cuid } = getRouterParams(event);
  const { keyword, location, language } = input.data;

  try {
    return await getSerpOpportunityDetail(
      session.user.id,
      cuid as string,
      keyword,
      location !== undefined && language !== undefined
        ? { locationCode: location, languageCode: language }
        : undefined,
    );
  } catch (error) {
    handleServiceError(error);
  }
});
