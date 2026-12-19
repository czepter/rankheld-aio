import { createError, defineEventHandler, getRouterParams } from "h3";

import { getUrlSubmissionQuota } from "#server/services/bing/quota";
import { auth } from "#server/utils/auth";
import { handleServiceError } from "#server/utils/service-error-http";

/** What the project's Bing site may still submit today. */
export default defineEventHandler(async (event) => {
  const session = await auth.api.getSession({ headers: event.headers });
  if (!session?.user?.id) throw createError({ statusCode: 401 });

  const { cuid } = getRouterParams(event);

  try {
    return await getUrlSubmissionQuota(session.user.id, cuid as string);
  } catch (error) {
    handleServiceError(error);
  }
});
