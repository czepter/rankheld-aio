import {
  createError,
  defineEventHandler,
  getRouterParams,
  readBody,
} from "h3";

import { saveKeywords } from "#server/services/research/saved-keywords";
import { auth } from "#server/utils/auth";
import { saveKeywordsBodySchema } from "#server/utils/saved-keywords-body";
import { handleServiceError } from "#server/utils/service-error-http";

/**
 * Saves keywords: from a cached research result (`from`, with the metrics of
 * the cache, never a new provider call) or by hand (`items`). An existing row
 * is updated and its tags merged; more than the project's limit is 422
 * `over_limit` with the remaining capacity.
 */
export default defineEventHandler(async (event) => {
  const session = await auth.api.getSession({ headers: event.headers });
  if (!session?.user?.id) throw createError({ statusCode: 401 });
  const { cuid } = getRouterParams(event);
  const body = saveKeywordsBodySchema.safeParse(await readBody(event));
  if (!body.success) {
    throw createError({ statusCode: 400, statusMessage: "Invalid body" });
  }
  try {
    return await saveKeywords(session.user.id, cuid as string, body.data);
  } catch (error) {
    handleServiceError(error);
  }
});
