import { createError, defineEventHandler, getRouterParams } from "h3";

import { suggestSeeds } from "#server/services/research/keyword-research";
import { auth } from "#server/utils/auth";
import { handleServiceError } from "#server/utils/service-error-http";

/** Up to 10 suggested seeds, free: Search Console queries, then project topics. */
export default defineEventHandler(async (event) => {
  const session = await auth.api.getSession({ headers: event.headers });
  if (!session?.user?.id) throw createError({ statusCode: 401 });
  const { cuid } = getRouterParams(event);
  try {
    return { seeds: await suggestSeeds(session.user.id, cuid as string) };
  } catch (error) {
    handleServiceError(error);
  }
});
