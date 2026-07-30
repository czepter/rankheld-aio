import { defineEventHandler, getQuery, getRouterParams } from "h3";

import { requireOwnedProject } from "#server/services/projects/ownership";
import { projectDomain } from "#server/services/serp/constants";
import { getProjectSerpTrend } from "#server/services/serp/trend";
import { handleServiceError } from "#server/utils/service-error-http";
import { auth } from "#server/utils/auth";
import type { SerpTrendResponse } from "~~/shared/types/serp-rankings";

export default defineEventHandler(async (event): Promise<SerpTrendResponse> => {
  const session = await auth.api.getSession({ headers: event.headers });
  if (!session?.user?.id) throw createError({ statusCode: 401 });

  const { cuid } = getRouterParams(event);

  try {
    const project = await requireOwnedProject(session.user.id, cuid as string);

    const query = getQuery(event);
    const days = Number(query.days) > 0 ? Number(query.days) : 90;

    const trend = await getProjectSerpTrend(
      project.id,
      projectDomain(project.rootUrl ?? ""),
      days,
    );
    return { trend };
  } catch (error) {
    handleServiceError(error);
  }
});
