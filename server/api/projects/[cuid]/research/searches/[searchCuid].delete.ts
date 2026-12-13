import { createError, defineEventHandler, getRouterParams } from "h3";

import { removeSearch } from "#server/services/research/history";
import { auth } from "#server/utils/auth";
import { handleServiceError } from "#server/utils/service-error-http";

/** Removes one entry of the research history. */
export default defineEventHandler(async (event) => {
  const session = await auth.api.getSession({ headers: event.headers });
  if (!session?.user?.id) throw createError({ statusCode: 401 });
  const { cuid, searchCuid } = getRouterParams(event);
  try {
    await removeSearch(session.user.id, cuid as string, searchCuid as string);
    return { removed: true };
  } catch (error) {
    handleServiceError(error);
  }
});
