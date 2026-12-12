import {
  createError,
  defineEventHandler,
  getRouterParams,
  readBody,
  setResponseHeaders,
} from "h3";
import { z } from "zod";

import { exportKeywordGap } from "#server/services/research/competitor-research-export";
import { auth } from "#server/utils/auth";
import {
  gapViewSchema,
  idSchema,
  routeId,
} from "#server/utils/competitor-research-body";
import { handleServiceError } from "#server/utils/service-error-http";
import { GAP_VIEWS } from "~~/shared/types/competitor-research";

const bodySchema = z
  .object({
    searchCuid: idSchema,
    format: z.enum(["csv", "tsv"]),
    locale: z.enum(["de", "en"]),
    view: z.enum(GAP_VIEWS).optional(),
    keywords: z.array(z.string().max(200)).max(12_000).optional(),
    filter: gapViewSchema.shape.filter,
    sort: gapViewSchema.shape.sort,
    direction: z.enum(["asc", "desc"]).optional(),
  })
  .strict();

const CONTENT_TYPES = {
  csv: "text/csv; charset=utf-8",
  tsv: "text/tab-separated-values; charset=utf-8",
};

/**
 * Export of the keyword gap, as the page shows it (tab, filter, sort). Reads the
 * cache only: an export never pays. A domain that is incomplete is exported as
 * far as it is loaded and named in `X-Export-Missing`.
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
    const result = await exportKeywordGap(
      session.user.id,
      routeId(cuid),
      body.data,
    );
    setResponseHeaders(event, {
      "Content-Type": CONTENT_TYPES[body.data.format],
      "Content-Disposition": `attachment; filename="${result.fileName}"`,
      "X-Export-Rows": String(result.rows),
      "X-Export-Total": String(result.total),
      "X-Export-Truncated": String(result.truncated),
      "X-Export-Missing": result.missing.join(","),
    });
    return result.body;
  } catch (error) {
    handleServiceError(error);
  }
});
