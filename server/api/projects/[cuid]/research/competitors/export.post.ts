import {
  createError,
  defineEventHandler,
  getRouterParams,
  readBody,
  setResponseHeaders,
} from "h3";
import { z } from "zod";

import { exportCompetitorDiscovery } from "#server/services/research/competitor-research-export";
import { auth } from "#server/utils/auth";
import { idSchema, routeId } from "#server/utils/competitor-research-body";
import { handleServiceError } from "#server/utils/service-error-http";

const bodySchema = z
  .object({
    searchCuid: idSchema,
    format: z.enum(["csv", "tsv"]),
    locale: z.enum(["de", "en"]),
    domains: z.array(z.string().max(300)).max(200).optional(),
    filter: z
      .object({
        q: z.string().max(300).optional(),
        statuses: z
          .array(z.enum(["own", "tracked", "declined", "new"]))
          .max(4)
          .optional(),
        minShared: z.number().finite().optional(),
      })
      .strict()
      .optional(),
  })
  .strict();

const CONTENT_TYPES = {
  csv: "text/csv; charset=utf-8",
  tsv: "text/tab-separated-values; charset=utf-8",
};

/** Export of the discovered domains. Reads the cache only: an expired answer is 409 `result_expired`, an export never pays. */
export default defineEventHandler(async (event) => {
  const session = await auth.api.getSession({ headers: event.headers });
  if (!session?.user?.id) throw createError({ statusCode: 401 });
  const { cuid } = getRouterParams(event);
  const body = bodySchema.safeParse(await readBody(event));
  if (!body.success) {
    throw createError({ statusCode: 400, statusMessage: "Invalid body" });
  }
  try {
    const result = await exportCompetitorDiscovery(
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
    });
    return result.body;
  } catch (error) {
    handleServiceError(error);
  }
});
