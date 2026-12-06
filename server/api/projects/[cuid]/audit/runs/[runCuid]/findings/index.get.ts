import { createError, defineEventHandler, getQuery, getRouterParams } from "h3";
import { z } from "zod";

import { listFindingChecks } from "#server/services/audit/results";
import { auth } from "#server/utils/auth";
import { handleServiceError } from "#server/utils/service-error-http";

const querySchema = z.object({
  sort: z.enum(["severity", "clicks"]).default("severity"),
});

export default defineEventHandler(async (event) => {
  const session = await auth.api.getSession({ headers: event.headers });
  if (!session?.user?.id) throw createError({ statusCode: 401 });
  const { cuid, runCuid } = getRouterParams(event) as {
    cuid: string;
    runCuid: string;
  };
  const query = querySchema.safeParse(getQuery(event));
  if (!query.success) {
    throw createError({ statusCode: 400, statusMessage: "Invalid query" });
  }

  try {
    return await listFindingChecks(session.user.id, cuid, runCuid, query.data);
  } catch (error) {
    handleServiceError(error);
  }
});
