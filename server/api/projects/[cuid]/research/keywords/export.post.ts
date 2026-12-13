import {
  createError,
  defineEventHandler,
  getRouterParams,
  readBody,
  setResponseHeaders,
} from "h3";
import { z } from "zod";

import { exportKeywordResearch } from "#server/services/research/keyword-research-export";
import { auth } from "#server/utils/auth";
import { handleServiceError } from "#server/utils/service-error-http";
import { SEARCH_INTENTS } from "~~/shared/utils/search-intent";

const number = z.number().finite().optional();

const bodySchema = z
  .object({
    searchCuid: z.string().min(1).max(64),
    seed: z.string().min(1).max(200),
    format: z.enum(["csv", "tsv"]),
    locale: z.enum(["de", "en"]),
    keywords: z.array(z.string().max(200)).max(2000).optional(),
    filter: z
      .object({
        q: z.string().max(1000).optional(),
        exclude: z.string().max(1000).optional(),
        volumeMin: number,
        volumeMax: number,
        cpcMin: number,
        cpcMax: number,
        difficultyMin: number,
        difficultyMax: number,
        intent: z.array(z.enum(SEARCH_INTENTS)).max(5).optional(),
      })
      .strict()
      .optional(),
    sort: z
      .enum(["keyword", "volume", "cpc", "competition", "difficulty", "intent"])
      .optional(),
    direction: z.enum(["asc", "desc"]).optional(),
  })
  .strict();

const CONTENT_TYPES = {
  csv: "text/csv; charset=utf-8",
  tsv: "text/tab-separated-values; charset=utf-8",
};

/**
 * Export of one seed's result table. Reads the cache only: an expired result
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
    const result = await exportKeywordResearch(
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
