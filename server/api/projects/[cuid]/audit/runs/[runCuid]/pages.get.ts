import { createError, defineEventHandler, getQuery, getRouterParams } from "h3";
import { z } from "zod";

import { listAuditPages } from "#server/services/audit/runs";
import { auth } from "#server/utils/auth";
import { handleServiceError } from "#server/utils/service-error-http";

const querySchema = z.object({
  cursor: z.coerce.number().int().positive().optional(),
  limit: z.coerce.number().int().min(1).max(500).default(100),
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
    return await listAuditPages(session.user.id, cuid, runCuid, query.data);
  } catch (error) {
    handleServiceError(error);
  }
});
