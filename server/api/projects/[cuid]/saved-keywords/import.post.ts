import {
  createError,
  defineEventHandler,
  getRouterParams,
  readBody,
} from "h3";

import { importKeywords } from "#server/services/research/saved-keyword-import";
import { auth } from "#server/utils/auth";
import { importBodySchema } from "#server/utils/saved-keywords-body";
import { handleServiceError } from "#server/utils/service-error-http";

/**
 * Imports keywords from pasted lines or a CSV text. With `fetchMetrics` a
 * metric refresh of the new rows starts; `maxCostUsd` is the `maxUsd` of the
 * estimate the user confirmed.
 */
export default defineEventHandler(async (event) => {
  const session = await auth.api.getSession({ headers: event.headers });
  if (!session?.user?.id) throw createError({ statusCode: 401 });
  const { cuid } = getRouterParams(event);
  const body = importBodySchema.safeParse(await readBody(event));
  if (!body.success) {
    throw createError({ statusCode: 400, statusMessage: "Invalid body" });
  }
  try {
    return await importKeywords(session.user.id, cuid as string, body.data);
  } catch (error) {
    handleServiceError(error);
  }
});
