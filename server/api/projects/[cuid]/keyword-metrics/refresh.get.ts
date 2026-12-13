import {
  createError,
  defineEventHandler,
  getRouterParams,
} from "h3";

import { getMetricsRefresh } from "#server/services/research/keyword-metrics-refresh";
import { auth } from "#server/utils/auth";
import { handleServiceError } from "#server/utils/service-error-http";

/** The project's open metric refresh, else its latest; `null` when there is none. */
export default defineEventHandler(async (event) => {
  const session = await auth.api.getSession({ headers: event.headers });
  if (!session?.user?.id) throw createError({ statusCode: 401 });
  const { cuid } = getRouterParams(event);
  try {
    return { run: await getMetricsRefresh(session.user.id, cuid as string) };
  } catch (error) {
    handleServiceError(error);
  }
});
