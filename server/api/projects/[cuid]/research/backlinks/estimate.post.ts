import { createError, defineEventHandler, getRouterParams, readBody } from "h3";

import { estimateBacklinkRequest } from "#server/services/research/backlinks";
import { estimateBacklinkTableRequest } from "#server/services/research/backlink-tables";
import { auth } from "#server/utils/auth";
import { backlinkEstimateBodySchema } from "#server/utils/backlinks-body";
import { backlinkTablesEstimateBodySchema } from "#server/utils/backlink-tables-body";
import { handleServiceError } from "#server/utils/service-error-http";
import { BACKLINK_TABLE_ESTIMATE_KINDS } from "~~/shared/types/backlink-tables";

/**
 * What a request would cost. No provider call, no write. 0 and `cached` when
 * the cache would answer. `kind` is `summary`, `history` or `archive` (the
 * overview) or `links`, `referring_domains`, `pages` or `load_all` (the tables:
 * the same fields as the table's own route; `load_all` adds `table` and `rows`).
 */
export default defineEventHandler(async (event) => {
  const session = await auth.api.getSession({ headers: event.headers });
  if (!session?.user?.id) throw createError({ statusCode: 401 });
  const { cuid } = getRouterParams(event);
  const raw = await readBody(event);
  const kind = (raw as { kind?: unknown } | null)?.kind;
  const isTableKind = (
    BACKLINK_TABLE_ESTIMATE_KINDS as readonly unknown[]
  ).includes(kind);
  if (isTableKind) {
    const body = backlinkTablesEstimateBodySchema.safeParse(raw);
    if (!body.success) {
      throw createError({ statusCode: 400, statusMessage: "Invalid body" });
    }
    try {
      return await estimateBacklinkTableRequest(
        session.user.id,
        cuid as string,
        body.data,
      );
    } catch (error) {
      handleServiceError(error);
    }
  }
  const body = backlinkEstimateBodySchema.safeParse(raw);
  if (!body.success) {
    throw createError({ statusCode: 400, statusMessage: "Invalid body" });
  }
  try {
    return await estimateBacklinkRequest(session.user.id, cuid as string, {
      ...body.data,
      target: body.data.target ?? "",
    });
  } catch (error) {
    handleServiceError(error);
  }
});
