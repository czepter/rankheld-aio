import {
  createError,
  defineEventHandler,
  getRouterParams,
  readBody,
  setResponseHeaders,
} from "h3";

import { exportBacklinkTable } from "#server/services/research/backlink-tables-export";
import { auth } from "#server/utils/auth";
import { backlinkTablesExportBodySchema } from "#server/utils/backlink-tables-body";
import { handleServiceError } from "#server/utils/service-error-http";

const CONTENT_TYPES = {
  csv: "text/csv; charset=utf-8",
  tsv: "text/tab-separated-values; charset=utf-8",
};

/**
 * Export of a backlink table. `load: "loaded"` reads the pages already loaded
 * from the cache and never pays (an expired page is 409 `result_expired`).
 * `load: "all"` is "Alle laden": it needs `maxCostUsd`, or `confirmed: true`
 * from a caller who may not see amounts (400 `confirm_required`, with the
 * estimate only for a caller who may see it) and pays block by block under it; a failed block, a
 * reached limit or a closed connection stops it, with the rows loaded so far,
 * `X-Export-Truncated: true` and the number of missing rows.
 */
export default defineEventHandler(async (event) => {
  const session = await auth.api.getSession({ headers: event.headers });
  if (!session?.user?.id) throw createError({ statusCode: 401 });
  const { cuid } = getRouterParams(event);
  const body = backlinkTablesExportBodySchema.safeParse(await readBody(event));
  if (!body.success) {
    throw createError({ statusCode: 400, statusMessage: "Invalid body" });
  }
  try {
    const result = await exportBacklinkTable(
      session.user.id,
      cuid as string,
      body.data,
      {
        // "Alle laden" buys nothing more for a client that has closed the connection.
        clientGone: () =>
          event.node.res.destroyed === true ||
          event.node.req.socket?.destroyed === true,
      },
    );
    setResponseHeaders(event, {
      "Content-Type": CONTENT_TYPES[body.data.format],
      "Content-Disposition": `attachment; filename="${result.fileName}"`,
      "X-Export-Rows": String(result.rows),
      "X-Export-Total": result.total === null ? "" : String(result.total),
      "X-Export-Truncated": String(result.truncated),
      "X-Export-Missing": result.missing === null ? "" : String(result.missing),
      "X-Export-Stop": result.stop?.code ?? "",
      "X-Export-Cost": result.costUsd === null ? "" : String(result.costUsd),
    });
    return result.body;
  } catch (error) {
    handleServiceError(error);
  }
});
