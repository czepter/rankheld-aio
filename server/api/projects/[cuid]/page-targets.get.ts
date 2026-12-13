import { createError, defineEventHandler, getQuery, getRouterParams } from "h3";

import { listPageTargets } from "#server/services/website-check/targets";
import { auth } from "#server/utils/auth";
import { handleServiceError } from "#server/utils/service-error-http";
import { PAGE_TARGET_FILTERS } from "~~/shared/utils/page-target";

export default defineEventHandler(async (event) => {
  const session = await auth.api.getSession({ headers: event.headers });
  if (!session?.user?.id) throw createError({ statusCode: 401 });

  const { cuid } = getRouterParams(event);
  const query = getQuery(event);

  try {
    return await listPageTargets(session.user.id, cuid as string, {
      filter: PAGE_TARGET_FILTERS.find((value) => value === query.filter),
      search: typeof query.search === "string" ? query.search : undefined,
      page: Number(query.page) || undefined,
    });
  } catch (error) {
    handleServiceError(error);
  }
});
