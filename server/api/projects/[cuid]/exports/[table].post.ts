import {
  createError,
  defineEventHandler,
  getRouterParams,
  readBody,
  setResponseHeaders,
} from "h3";
import { z } from "zod";

import { AUDIT_PAGE_SORTS } from "#server/services/audit/results";
import { runExport } from "#server/services/exports/run-export";
import { auditPageQuerySchema } from "#server/utils/audit-query";
import { auth } from "#server/utils/auth";
import { handleServiceError } from "#server/utils/service-error-http";

const bodySchema = z
  .object({
    format: z.enum(["csv", "tsv", "json"]),
    scope: z.enum(["all", "selected"]),
    ids: z
      .array(z.union([z.string(), z.number().int()]))
      .max(50_000)
      .optional(),
    filters: auditPageQuerySchema.extend({
      runCuid: z.string().min(1),
      severity: z.enum(["critical", "warning", "info"]).optional(),
      change: z.enum(["new", "open"]).optional(),
    }),
    search: z.string().max(200).optional(),
    sort: z
      .object({
        key: z.enum(AUDIT_PAGE_SORTS),
        direction: z.enum(["asc", "desc"]),
      })
      .optional(),
    locale: z.enum(["de", "en"]),
  })
  .strict();

const CONTENT_TYPES = {
  csv: "text/csv; charset=utf-8",
  tsv: "text/tab-separated-values; charset=utf-8",
  json: "application/json; charset=utf-8",
};

export default defineEventHandler(async (event) => {
  const session = await auth.api.getSession({ headers: event.headers });
  if (!session?.user?.id) throw createError({ statusCode: 401 });
  const { cuid, table } = getRouterParams(event) as {
    cuid: string;
    table: string;
  };
  const body = bodySchema.safeParse(await readBody(event));
  if (!body.success) {
    throw createError({ statusCode: 400, statusMessage: "Invalid body" });
  }
  const { search, ...input } = body.data;
  if (search) input.filters.q = search;

  try {
    const result = await runExport(session.user.id, cuid, table, input);
    setResponseHeaders(event, {
      "Content-Type": CONTENT_TYPES[input.format],
      "Content-Disposition": `attachment; filename="${result.fileName}"`,
      "X-Export-Rows": String(result.rows),
      "X-Export-Total": String(result.total),
      "X-Export-Truncated": String(result.truncated),
    });
    return result.body;
  } catch (error) {
    handleServiceError(error);
  }
});
