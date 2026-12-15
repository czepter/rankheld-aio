import { createError, defineEventHandler, getQuery, getRouterParams } from "h3";
import { z } from "zod";

import { listAuditRuns } from "#server/services/audit/runs";
import { auth } from "#server/utils/auth";
import { handleServiceError } from "#server/utils/service-error-http";
import { isBrowserlessConfigured } from "#server/workers/lib/browserless";

const querySchema = z.object({
  cursor: z.string().min(1).max(64).optional(),
  limit: z.coerce.number().int().min(1).max(100).default(20),
});

export default defineEventHandler(async (event) => {
  const session = await auth.api.getSession({ headers: event.headers });
  if (!session?.user?.id) throw createError({ statusCode: 401 });
  const { cuid } = getRouterParams(event) as { cuid: string };
  const query = querySchema.safeParse(getQuery(event));
  if (!query.success) {
    throw createError({ statusCode: 400, statusMessage: "Invalid query" });
  }

  try {
    return {
      ...(await listAuditRuns(session.user.id, cuid, query.data)),
      // The start form disables rendering without it.
      renderAvailable: isBrowserlessConfigured(),
      serverNow: Date.now(),
    };
  } catch (error) {
    handleServiceError(error);
  }
});
