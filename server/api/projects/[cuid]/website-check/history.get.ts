import { createError, defineEventHandler, getQuery, getRouterParams } from "h3";

import {
  getCheckHistory,
  getPageHistory,
} from "#server/services/website-check/history";
import { auth } from "#server/utils/auth";
import { handleServiceError } from "#server/utils/service-error-http";

/** `?url=` for one page's history, `?check=` for one check's. */
export default defineEventHandler(async (event) => {
  const session = await auth.api.getSession({ headers: event.headers });
  if (!session?.user?.id) throw createError({ statusCode: 401 });

  const { cuid } = getRouterParams(event);
  const { url, check } = getQuery(event);

  try {
    if (typeof url === "string" && url) {
      return await getPageHistory(session.user.id, cuid as string, url);
    }
    if (typeof check === "string" && check) {
      return await getCheckHistory(session.user.id, cuid as string, check);
    }
    throw createError({ statusCode: 400, statusMessage: "url or check" });
  } catch (error) {
    handleServiceError(error);
  }
});
