import {
  createError,
  defineEventHandler,
  getRouterParams,
  readBody,
} from "h3";

import { estimateKeywordResearch } from "#server/services/research/keyword-research";
import { auth } from "#server/utils/auth";
import { keywordResearchBodySchema } from "#server/utils/keyword-research-body";
import { handleServiceError } from "#server/utils/service-error-http";

/** What a search would cost. No provider call, no write. */
export default defineEventHandler(async (event) => {
  const session = await auth.api.getSession({ headers: event.headers });
  if (!session?.user?.id) throw createError({ statusCode: 401 });
  const { cuid } = getRouterParams(event);
  const body = keywordResearchBodySchema.safeParse(await readBody(event));
  if (!body.success) {
    throw createError({ statusCode: 400, statusMessage: "Invalid body" });
  }
  try {
    return await estimateKeywordResearch(
      session.user.id,
      cuid as string,
      body.data,
    );
  } catch (error) {
    handleServiceError(error);
  }
});
