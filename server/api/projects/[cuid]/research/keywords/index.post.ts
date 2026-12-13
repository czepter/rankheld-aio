import {
  createError,
  defineEventHandler,
  getRouterParams,
  readBody,
} from "h3";

import { runKeywordResearch } from "#server/services/research/keyword-research";
import { auth } from "#server/utils/auth";
import { keywordResearchRunBodySchema } from "#server/utils/keyword-research-body";
import { handleServiceError } from "#server/utils/service-error-http";

/**
 * Runs a keyword research search through the provider gateway. `maxCostUsd`
 * is the `maxUsd` of the estimate the user confirmed.
 */
export default defineEventHandler(async (event) => {
  const session = await auth.api.getSession({ headers: event.headers });
  if (!session?.user?.id) throw createError({ statusCode: 401 });
  const { cuid } = getRouterParams(event);
  const body = keywordResearchRunBodySchema.safeParse(await readBody(event));
  if (!body.success) {
    throw createError({ statusCode: 400, statusMessage: "Invalid body" });
  }
  const { maxCostUsd, confirmed, ...input } = body.data;
  try {
    return await runKeywordResearch(session.user.id, cuid as string, input, {
      maxCostUsd,
      confirmed,
    });
  } catch (error) {
    handleServiceError(error);
  }
});
