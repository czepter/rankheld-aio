import { createError, defineEventHandler, getRouterParams } from "h3";

import { requireProjectAccess } from "#server/services/projects/access";
import { declineCompetitorDomain } from "#server/services/serp/competitors";
import { handleServiceError } from "#server/utils/service-error-http";
import { auth } from "#server/utils/auth";

export default defineEventHandler(async (event) => {
  const session = await auth.api.getSession({ headers: event.headers });
  if (!session?.user?.id) throw createError({ statusCode: 401 });

  const { cuid, domain: rawDomain } = getRouterParams(event);
  const domain = decodeURIComponent(rawDomain as string);

  try {
    const project = await requireProjectAccess(
      session.user.id,
      cuid as string,
      "project.write",
    );

    await declineCompetitorDomain(project.id, domain);

    return { ok: true };
  } catch (error) {
    handleServiceError(error);
  }
});
