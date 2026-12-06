import { createError, defineEventHandler, getQuery, getRouterParams } from "h3";
import { z } from "zod";

import { listFindingUrls } from "#server/services/audit/results";
import { auth } from "#server/utils/auth";
import { handleServiceError } from "#server/utils/service-error-http";

const querySchema = z.object({
  cursor: z.coerce.number().int().positive().optional(),
  limit: z.coerce.number().int().min(1).max(500).default(100),
  change: z.enum(["new", "open"]).optional(),
  sort: z.enum(["url", "clicks"]).default("url"),
});

export default defineEventHandler(async (event) => {
  const session = await auth.api.getSession({ headers: event.headers });
  if (!session?.user?.id) throw createError({ statusCode: 401 });
  const { cuid, runCuid, checkId } = getRouterParams(event) as {
    cuid: string;
    runCuid: string;
    checkId: string;
  };
  const query = querySchema.safeParse(getQuery(event));
  if (!query.success) {
    throw createError({ statusCode: 400, statusMessage: "Invalid query" });
  }

  try {
    return await listFindingUrls(
      session.user.id,
      cuid,
      runCuid,
      checkId,
      query.data,
    );
  } catch (error) {
    handleServiceError(error);
  }
});
