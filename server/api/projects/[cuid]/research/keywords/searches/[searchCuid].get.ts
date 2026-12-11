import { createError, defineEventHandler, getRouterParams } from "h3";

import { openResearchSearch } from "#server/services/research/keyword-research";
import { auth } from "#server/utils/auth";
import { handleServiceError } from "#server/utils/service-error-http";

/**
 * Reopens a search from the cache only. A read never pays: when the answers
 * are gone this returns `{ expired: true, estimate }` and sends nothing.
 */
export default defineEventHandler(async (event) => {
  const session = await auth.api.getSession({ headers: event.headers });
  if (!session?.user?.id) throw createError({ statusCode: 401 });
  const { cuid, searchCuid } = getRouterParams(event);
  try {
    return await openResearchSearch(
      session.user.id,
      cuid as string,
      searchCuid as string,
    );
  } catch (error) {
    handleServiceError(error);
  }
});
