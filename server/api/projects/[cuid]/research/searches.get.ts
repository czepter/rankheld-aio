import { createError, defineEventHandler, getQuery, getRouterParams } from "h3";

import { listSearches } from "#server/services/research/history";
import { auth } from "#server/utils/auth";
import { handleServiceError } from "#server/utils/service-error-http";

/** The research history of one kind (`?kind=domain`), newest first, at most 20. */
export default defineEventHandler(async (event) => {
  const session = await auth.api.getSession({ headers: event.headers });
  if (!session?.user?.id) throw createError({ statusCode: 401 });
  const { cuid } = getRouterParams(event);
  const { kind } = getQuery(event);
  if (typeof kind !== "string" || kind === "") {
    throw createError({ statusCode: 400, statusMessage: "kind is required" });
  }
  try {
    return {
      searches: await listSearches(session.user.id, cuid as string, kind),
    };
  } catch (error) {
    handleServiceError(error);
  }
});
