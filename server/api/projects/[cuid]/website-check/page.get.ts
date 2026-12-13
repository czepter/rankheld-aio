import { createError, defineEventHandler, getQuery, getRouterParams } from "h3";

import { getPageCheck } from "#server/services/website-check/page-detail";
import { auth } from "#server/utils/auth";
import { handleServiceError } from "#server/utils/service-error-http";

export default defineEventHandler(async (event) => {
  const session = await auth.api.getSession({ headers: event.headers });
  if (!session?.user?.id) throw createError({ statusCode: 401 });

  const { cuid } = getRouterParams(event);
  const { url } = getQuery(event);

  try {
    if (typeof url !== "string" || !url) {
      throw createError({ statusCode: 400, statusMessage: "url" });
    }
    return await getPageCheck(session.user.id, cuid as string, url);
  } catch (error) {
    handleServiceError(error);
  }
});
