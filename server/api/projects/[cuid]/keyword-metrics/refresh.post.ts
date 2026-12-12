import {
  createError,
  defineEventHandler,
  getRouterParams,
  readBody,
  setResponseStatus,
} from "h3";

import { startMetricsRefresh } from "#server/services/research/keyword-metrics-refresh";
import { auth } from "#server/utils/auth";
import { refreshRunBodySchema } from "#server/utils/saved-keywords-body";
import { handleServiceError } from "#server/utils/service-error-http";

/**
 * Starts a metric refresh (a job). 202 with the run; 200 with `started: false`
 * when nothing needs fetching (every keyword is fresh); 409 `refresh_open` while
 * another refresh of the project runs. `maxCostUsd` is the `maxUsd` of the
 * estimate the user confirmed.
 */
export default defineEventHandler(async (event) => {
  const session = await auth.api.getSession({ headers: event.headers });
  if (!session?.user?.id) throw createError({ statusCode: 401 });
  const { cuid } = getRouterParams(event);
  const body = refreshRunBodySchema.safeParse(await readBody(event));
  if (!body.success) {
    throw createError({ statusCode: 400, statusMessage: "Invalid body" });
  }
  try {
    const result = await startMetricsRefresh(
      session.user.id,
      cuid as string,
      body.data,
    );
    setResponseStatus(event, result.started ? 202 : 200);
    return result;
  } catch (error) {
    handleServiceError(error);
  }
});
