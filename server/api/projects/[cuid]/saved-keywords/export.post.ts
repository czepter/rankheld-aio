import {
  createError,
  defineEventHandler,
  getRouterParams,
  readBody,
  setResponseHeaders,
} from "h3";

import { exportSavedKeywords } from "#server/services/research/saved-keywords-export";
import { auth } from "#server/utils/auth";
import { exportBodySchema } from "#server/utils/saved-keywords-body";
import { handleServiceError } from "#server/utils/service-error-http";
import { parseSavedKeywordListQuery } from "~~/shared/utils/saved-keywords";

const CONTENT_TYPES = {
  csv: "text/csv; charset=utf-8",
  tsv: "text/tab-separated-values; charset=utf-8",
};

/**
 * Export of the saved list: the page's filter and sort, without pagination, up
 * to 50,000 rows. Reads stored metrics only; an export never pays.
 */
export default defineEventHandler(async (event) => {
  const session = await auth.api.getSession({ headers: event.headers });
  if (!session?.user?.id) throw createError({ statusCode: 401 });
  const { cuid } = getRouterParams(event);
  const body = exportBodySchema.safeParse(await readBody(event));
  if (!body.success) {
    throw createError({ statusCode: 400, statusMessage: "Invalid body" });
  }
  const parsed = parseSavedKeywordListQuery(body.data.query ?? {});
  if (!parsed.ok) {
    throw createError({ statusCode: 400, statusMessage: parsed.message });
  }
  try {
    const result = await exportSavedKeywords(session.user.id, cuid as string, {
      format: body.data.format,
      locale: body.data.locale,
      query: parsed.query,
      ids: body.data.ids,
    });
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
