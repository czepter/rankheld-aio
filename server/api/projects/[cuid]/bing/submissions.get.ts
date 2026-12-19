import { createError, defineEventHandler, getQuery, getRouterParams } from "h3";
import { z } from "zod";

import { listBingSubmissions } from "#server/services/bing/submit";
import { auth } from "#server/utils/auth";
import { handleServiceError } from "#server/utils/service-error-http";

const querySchema = z.object({
  limit: z.coerce.number().int().min(1).max(100).default(20),
  offset: z.coerce.number().int().min(0).default(0),
});

/** The log of URLs sent to Bing, newest first. */
export default defineEventHandler(async (event) => {
  const session = await auth.api.getSession({ headers: event.headers });
  if (!session?.user?.id) throw createError({ statusCode: 401 });

  const { cuid } = getRouterParams(event);

  const query = querySchema.safeParse(getQuery(event));
  if (!query.success) {
    throw createError({
      statusCode: 400,
      statusMessage: "Invalid query",
      data: query.error.flatten(),
    });
  }

  try {
    return await listBingSubmissions(
      session.user.id,
      cuid as string,
      query.data,
    );
  } catch (error) {
    handleServiceError(error);
  }
});
