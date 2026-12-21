import { defineEventHandler, getQuery, getRouterParams } from "h3";

import { requireProjectAccess } from "#server/services/projects/access";
import { projectDomain } from "#server/services/serp/constants";
import { getTrackedKeywordDetail } from "#server/services/serp/detail";
import { normalizeProjectPerformanceRequestDateRange } from "#server/utils/project-performance-filters";
import { handleServiceError } from "#server/utils/service-error-http";
import { auth } from "#server/utils/auth";
import type { KeywordRankingDetail } from "~~/shared/types/serp-rankings";

function firstQueryValue(value: unknown): string | undefined {
  if (Array.isArray(value)) return value.find((v) => typeof v === "string");
  return typeof value === "string" ? value : undefined;
}

export default defineEventHandler(
  async (event): Promise<KeywordRankingDetail> => {
    const session = await auth.api.getSession({ headers: event.headers });
    if (!session?.user?.id) throw createError({ statusCode: 401 });

    const { cuid, id } = getRouterParams(event);
    const query = getQuery(event);
    // Same date-range contract as the rankings page/GSC pages — see
    // serp-trend.get.ts's doc comment.
    const { startDate, endDate } = normalizeProjectPerformanceRequestDateRange({
      startDate: firstQueryValue(query.startDate),
      endDate: firstQueryValue(query.endDate),
    });
    const compare =
      firstQueryValue(query.compare) === "year" ? "year" : "previous";

    try {
      const project = await requireProjectAccess(
        session.user.id,
        cuid as string,
        "project.read",
      );

      const detail = await getTrackedKeywordDetail(
        project.id,
        projectDomain(project.rootUrl),
        id as string,
        { startDate, endDate, compare },
      );
      if (!detail) throw createError({ statusCode: 404 });

      return detail;
    } catch (error) {
      handleServiceError(error);
    }
  },
);
