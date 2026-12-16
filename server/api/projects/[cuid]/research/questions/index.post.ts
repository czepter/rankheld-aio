import { createError, defineEventHandler, getRouterParams, readBody } from "h3";

import { fetchPaaLookup } from "#server/services/serp/paa-live";
import { auth } from "#server/utils/auth";
import { routeId } from "#server/utils/competitor-research-body";
import { paaLookupBodySchema } from "#server/utils/paa-lookup-body";
import { handleServiceError } from "#server/utils/service-error-http";

/**
 * Fetches the questions of one search term with their answers and sources.
 * Paid, and stored: the answer stays readable under "Letzte Suchen".
 */
export default defineEventHandler(async (event) => {
  const session = await auth.api.getSession({ headers: event.headers });
  if (!session?.user?.id) throw createError({ statusCode: 401 });
  const { cuid } = getRouterParams(event);
  const body = paaLookupBodySchema.safeParse(await readBody(event));
  if (!body.success) {
    throw createError({ statusCode: 400, statusMessage: "Invalid body" });
  }
  try {
    return await fetchPaaLookup({
      userId: session.user.id,
      projectCuid: routeId(cuid),
      ...body.data,
    });
  } catch (error) {
    handleServiceError(error);
  }
});
