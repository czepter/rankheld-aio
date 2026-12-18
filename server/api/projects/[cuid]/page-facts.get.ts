import { createError, defineEventHandler, getQuery, getRouterParams } from "h3";

import { getPageFacts } from "#server/services/performance/page-facts";
import { auth } from "#server/utils/auth";
import { handleServiceError } from "#server/utils/service-error-http";

/** Audit, Lighthouse, Google index and tracked keywords of one page, by URL. */
export default defineEventHandler(async (event) => {
  const session = await auth.api.getSession({ headers: event.headers });
  if (!session?.user?.id) throw createError({ statusCode: 401 });

  const { cuid } = getRouterParams(event);
  const { url } = getQuery(event);
  if (typeof url !== "string" || !url) {
    throw createError({ statusCode: 400, statusMessage: "url" });
  }

  try {
    return await getPageFacts(session.user.id, cuid as string, url);
  } catch (error) {
    handleServiceError(error);
  }
});
