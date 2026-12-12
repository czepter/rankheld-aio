import { createError, defineEventHandler, getRouterParams, readBody } from "h3";

import { reopenBacklinkTable } from "#server/services/research/backlink-tables";
import { auth } from "#server/utils/auth";
import { backlinkTablesReopenBodySchema } from "#server/utils/backlink-tables-body";
import { handleServiceError } from "#server/utils/service-error-http";

/** Reopens a loaded table page from the cache. Never calls the provider and never pays: a page that has expired is 409 `result_expired`. */
export default defineEventHandler(async (event) => {
  const session = await auth.api.getSession({ headers: event.headers });
  if (!session?.user?.id) throw createError({ statusCode: 401 });
  const { cuid } = getRouterParams(event);
  const body = backlinkTablesReopenBodySchema.safeParse(await readBody(event));
  if (!body.success) {
    throw createError({ statusCode: 400, statusMessage: "Invalid body" });
  }
  try {
    const { table, ...input } = body.data;
    return await reopenBacklinkTable(
      session.user.id,
      cuid as string,
      table,
      input,
    );
  } catch (error) {
    handleServiceError(error);
  }
});
