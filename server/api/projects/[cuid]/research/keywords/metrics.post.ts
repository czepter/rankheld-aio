import {
  createError,
  defineEventHandler,
  getRouterParams,
  readBody,
} from "h3";
import { z } from "zod";

import {
  keepResearchMetrics,
  MAX_KEPT_KEYWORDS_PER_REQUEST,
} from "#server/services/research/keyword-metrics";
import { auth } from "#server/utils/auth";
import { handleServiceError } from "#server/utils/service-error-http";

const bodySchema = z
  .object({
    searchCuid: z.string().min(1).max(64),
    seed: z.string().min(1).max(200),
    keywords: z.array(z.string().max(200)).max(MAX_KEPT_KEYWORDS_PER_REQUEST),
  })
  .strict();

/**
 * Keeps the metrics of researched keywords for the project (after "Tracken").
 * Reads the numbers from the cached result, never from the request.
 */
export default defineEventHandler(async (event) => {
  const session = await auth.api.getSession({ headers: event.headers });
  if (!session?.user?.id) throw createError({ statusCode: 401 });
  const { cuid } = getRouterParams(event);
  const body = bodySchema.safeParse(await readBody(event));
  if (!body.success) {
    throw createError({ statusCode: 400, statusMessage: "Invalid body" });
  }
  try {
    return await keepResearchMetrics(session.user.id, cuid as string, body.data);
  } catch (error) {
    handleServiceError(error);
  }
});
