import { defineEventHandler, getQuery, getRouterParams, createError } from "h3";

import { requireProjectAccess } from "#server/services/projects/access";
import { getProjectBlockOverview } from "#server/services/serp/block-presence";
import { projectDomain } from "#server/services/serp/constants";
import { normalizeProjectPerformanceRequestDateRange } from "#server/utils/project-performance-filters";
import { handleServiceError } from "#server/utils/service-error-http";
import { auth } from "#server/utils/auth";
import type { SerpBlockOverview } from "~~/shared/types/serp-blocks";

function firstQueryValue(value: unknown): string | undefined {
  if (Array.isArray(value)) return value.find((v) => typeof v === "string");
  return typeof value === "string" ? value : undefined;
}

export default defineEventHandler(async (event): Promise<SerpBlockOverview> => {
  const session = await auth.api.getSession({ headers: event.headers });
  if (!session?.user?.id) throw createError({ statusCode: 401 });

  const { cuid } = getRouterParams(event);

  try {
    const project = await requireProjectAccess(
      session.user.id,
      cuid as string,
      "project.read",
    );
    const query = getQuery(event);
    const range = normalizeProjectPerformanceRequestDateRange({
      startDate: firstQueryValue(query.startDate),
      endDate: firstQueryValue(query.endDate),
    });

    return await getProjectBlockOverview(
      project.id,
      {
        domain: projectDomain(project.rootUrl),
        profileUrls: project.ownProfileUrls,
        businessName: project.googleBusinessName,
      },
      {
        ...range,
        compare:
          firstQueryValue(query.compare) === "year" ? "year" : "previous",
      },
    );
  } catch (error) {
    handleServiceError(error);
  }
});
