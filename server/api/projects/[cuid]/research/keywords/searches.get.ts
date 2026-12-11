import { createError, defineEventHandler, getRouterParams } from "h3";

import { listResearchSearches } from "#server/services/research/keyword-research";
import { auth } from "#server/utils/auth";
import { handleServiceError } from "#server/utils/service-error-http";

/** The history: the 20 newest keyword searches of the project. */
export default defineEventHandler(async (event) => {
  const session = await auth.api.getSession({ headers: event.headers });
  if (!session?.user?.id) throw createError({ statusCode: 401 });
  const { cuid } = getRouterParams(event);
  try {
    return { searches: await listResearchSearches(session.user.id, cuid as string) };
  } catch (error) {
    handleServiceError(error);
  }
});
