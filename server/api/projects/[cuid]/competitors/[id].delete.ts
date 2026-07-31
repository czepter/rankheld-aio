import { createError, defineEventHandler, getRouterParams } from "h3";

import { requireOwnedProject } from "#server/services/projects/ownership";
import { removeCompetitor } from "#server/services/serp/competitors";
import { handleServiceError } from "#server/utils/service-error-http";
import { auth } from "#server/utils/auth";

export default defineEventHandler(async (event) => {
  const session = await auth.api.getSession({ headers: event.headers });
  if (!session?.user?.id) throw createError({ statusCode: 401 });

  const { cuid, id } = getRouterParams(event);

  try {
    const project = await requireOwnedProject(session.user.id, cuid as string);

    const result = await removeCompetitor(project.id, id as string);
    if (!result.ok) throw createError({ statusCode: 404 });

    return { ok: true };
  } catch (error) {
    handleServiceError(error);
  }
});
