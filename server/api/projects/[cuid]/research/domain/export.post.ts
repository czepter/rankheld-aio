import {
  createError,
  defineEventHandler,
  getRouterParams,
  readBody,
  setResponseHeaders,
} from "h3";
import { z } from "zod";

import { exportDomainTable } from "#server/services/research/domain-export";
import { auth } from "#server/utils/auth";
import { domainEstimateBodySchema } from "#server/utils/domain-research-body";
import { handleServiceError } from "#server/utils/service-error-http";

const bodySchema = domainEstimateBodySchema
  .omit({ kind: true })
  .extend({
    table: z.enum(["keywords", "pages"]),
    pages: z.array(z.number().int().positive()).min(1).max(250),
    format: z.enum(["csv", "tsv"]),
    locale: z.enum(["de", "en"]),
  })
  .strict();

const CONTENT_TYPES = {
  csv: "text/csv; charset=utf-8",
  tsv: "text/tab-separated-values; charset=utf-8",
};

/**
 * Export of the loaded rows of a domain research table. Reads the cache only:
 * an expired page is 409 `result_expired`, an export never pays.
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
    const result = await exportDomainTable(
      session.user.id,
      cuid as string,
      body.data,
    );
    setResponseHeaders(event, {
      "Content-Type": CONTENT_TYPES[body.data.format],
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
