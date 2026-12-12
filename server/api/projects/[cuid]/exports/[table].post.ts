import {
  createError,
  defineEventHandler,
  getRouterParams,
  readBody,
  setResponseHeaders,
} from "h3";
import { z } from "zod";

import { runExport } from "#server/services/exports/run-export";
import { auth } from "#server/utils/auth";
import { handleServiceError } from "#server/utils/service-error-http";

// The table's own request is checked by the table's source; the route reads
// only what every export has.
const envelopeSchema = z
  .object({
    format: z.enum(["csv", "tsv", "json"]),
    locale: z.enum(["de", "en"]),
  })
  .loose();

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
  const body = envelopeSchema.safeParse(await readBody(event));
  if (!body.success) {
    throw createError({ statusCode: 400, statusMessage: "Invalid body" });
  }

  try {
    const result = await runExport(session.user.id, cuid, table, body.data);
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
