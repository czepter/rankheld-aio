import { createError, defineEventHandler, getQuery, getRouterParams } from "h3";

import { z } from "zod";

import {
  AUDIT_PAGE_SORTS,
  listAuditPages,
} from "#server/services/audit/results";
import { auditPageQuerySchema } from "#server/utils/audit-query";
import { auth } from "#server/utils/auth";
import { handleServiceError } from "#server/utils/service-error-http";

const querySchema = auditPageQuerySchema.extend({
  cursor: z.coerce.number().int().positive().optional(),
  limit: z.coerce.number().int().min(1).max(500).default(100),
  sort: z.enum(AUDIT_PAGE_SORTS).default("crawl"),
  order: z.enum(["asc", "desc"]).default("asc"),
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
  const { cursor, limit, sort, order, ...filters } = query.data;

  try {
    return await listAuditPages(session.user.id, cuid, runCuid, {
      cursor,
      limit,
      sort,
      order,
      filters,
    });
  } catch (error) {
    handleServiceError(error);
  }
});
