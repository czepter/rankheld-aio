import { createError, defineEventHandler, getRouterParams } from "h3";

import { ServiceError } from "#server/services/errors";
import { requireOwnedProject } from "#server/services/projects/ownership";
import { declineCompetitorDomain } from "#server/services/serp/competitors";
import { auth } from "#server/utils/auth";

export default defineEventHandler(async (event) => {
  const session = await auth.api.getSession({ headers: event.headers });
  if (!session?.user?.id) throw createError({ statusCode: 401 });

  const { cuid, domain: rawDomain } = getRouterParams(event);
  const domain = decodeURIComponent(rawDomain as string);

  try {
    const project = await requireOwnedProject(session.user.id, cuid as string);

    await declineCompetitorDomain(project.id, domain);

    return { ok: true };
  } catch (error) {
    if (error instanceof ServiceError) {
      throw createError(
        error.statusCode < 500
          ? { statusCode: error.statusCode, statusMessage: error.message }
          : { statusCode: error.statusCode },
      );
    }
    throw error;
  }
});
