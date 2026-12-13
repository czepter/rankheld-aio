import { createError, defineEventHandler, getQuery, getRouterParams } from "h3";
import { z } from "zod";

import {
  listUrlInspections,
  MAX_HISTORY_LIMIT,
} from "#server/services/gsc/url-inspection";
import { handleServiceError } from "#server/utils/service-error-http";
import { auth } from "#server/utils/auth";

const querySchema = z.object({
  /** Cuid of a page; without it the project's latest inspections. */
  pageId: z.string().min(1).optional(),
  limit: z.coerce.number().int().min(1).max(MAX_HISTORY_LIMIT).optional(),
});

/** Stored URL inspections, newest first, with what changed each time. */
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
    return await listUrlInspections(
      session.user.id,
      cuid as string,
      query.data,
    );
  } catch (error) {
    handleServiceError(error);
  }
});
