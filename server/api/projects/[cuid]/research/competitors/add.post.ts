import { createError, defineEventHandler, getRouterParams, readBody } from "h3";

import { addDiscoveredCompetitors } from "#server/services/research/competitor-discovery";
import { auth } from "#server/utils/auth";
import {
  addCompetitorsBodySchema,
  routeId,
} from "#server/utils/competitor-research-body";
import { handleServiceError } from "#server/utils/service-error-http";

/**
 * Adds discovered domains to the competitor board. Declined domains, the own
 * domain, duplicates and domains over the project's limit are reported with a
 * reason, never dropped silently.
 */
export default defineEventHandler(async (event) => {
  const session = await auth.api.getSession({ headers: event.headers });
  if (!session?.user?.id) throw createError({ statusCode: 401 });
  const { cuid } = getRouterParams(event);
  const body = addCompetitorsBodySchema.safeParse(await readBody(event));
  if (!body.success) {
    throw createError({ statusCode: 400, statusMessage: "Invalid body" });
  }
  try {
    return await addDiscoveredCompetitors(
      session.user.id,
      routeId(cuid),
      body.data.domains,
    );
  } catch (error) {
    handleServiceError(error);
  }
});
