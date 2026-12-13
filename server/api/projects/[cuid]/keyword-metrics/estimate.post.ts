import {
  createError,
  defineEventHandler,
  getRouterParams,
  readBody,
} from "h3";

import { estimateMetricsRefresh } from "#server/services/research/keyword-metrics-refresh";
import { auth } from "#server/utils/auth";
import { refreshBodySchema } from "#server/utils/saved-keywords-body";
import { handleServiceError } from "#server/utils/service-error-http";

/**
 * What refreshing the metrics of a selection, of all saved keywords or of all
 * tracked keywords would cost. No provider call, no write.
 */
export default defineEventHandler(async (event) => {
  const session = await auth.api.getSession({ headers: event.headers });
  if (!session?.user?.id) throw createError({ statusCode: 401 });
  const { cuid } = getRouterParams(event);
  const body = refreshBodySchema.safeParse(await readBody(event));
  if (!body.success) {
    throw createError({ statusCode: 400, statusMessage: "Invalid body" });
  }
  try {
    return await estimateMetricsRefresh(session.user.id, cuid as string, body.data);
  } catch (error) {
    handleServiceError(error);
  }
});
