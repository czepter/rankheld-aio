import {
  createError,
  defineEventHandler,
  getRouterParams,
  readBody,
  setResponseHeaders,
} from "h3";
import { z } from "zod";

import { exportBacklinkTable } from "#server/services/research/backlinks-export";
import { auth } from "#server/utils/auth";
import { backlinkReopenBodySchema } from "#server/utils/backlinks-body";
import { handleServiceError } from "#server/utils/service-error-http";

const fileFields = {
  format: z.enum(["csv", "tsv"]),
  locale: z.enum(["de", "en"]),
};

// The archive is the project's own domain, so it takes no target.
const bodySchema = z.union([
  z.object({ table: z.literal("archive"), ...fileFields }).strict(),
  backlinkReopenBodySchema
    .extend({ table: z.enum(["figures", "history"]), ...fileFields })
    .strict(),
]);

const CONTENT_TYPES = {
  csv: "text/csv; charset=utf-8",
  tsv: "text/tab-separated-values; charset=utf-8",
};

/**
 * Export of what a backlink search paid for (figures, monthly points) or of the
 * own-domain archive. Reads the cache and the archive only: an expired result
 * is 409 `result_expired`, an export never pays.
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
    const result = await exportBacklinkTable(
      session.user.id,
      cuid as string,
      body.data,
    );
    setResponseHeaders(event, {
      "Content-Type": CONTENT_TYPES[body.data.format],
      "Content-Disposition": `attachment; filename="${result.fileName}"`,
      "X-Export-Rows": String(result.rows),
      "X-Export-Truncated": "false",
    });
    return result.body;
  } catch (error) {
    handleServiceError(error);
  }
});
