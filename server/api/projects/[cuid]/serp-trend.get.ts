import { defineEventHandler, getQuery, getRouterParams } from "h3";

import { requireProjectAccess } from "#server/services/projects/access";
import { projectDomain } from "#server/services/serp/constants";
import { serpDepthOfProject } from "#server/services/serp/depth";
import {
  getProjectSerpComparison,
  getProjectSerpLatestDayBreakdown,
  getProjectSerpTrend,
} from "#server/services/serp/trend";
import { normalizeProjectPerformanceRequestDateRange } from "#server/utils/project-performance-filters";
import { handleServiceError } from "#server/utils/service-error-http";
import { auth } from "#server/utils/auth";
import type { SerpTrendResponse } from "~~/shared/types/serp-rankings";

function firstQueryValue(value: unknown): string | undefined {
  if (Array.isArray(value)) return value.find((v) => typeof v === "string");
  return typeof value === "string" ? value : undefined;
}

export default defineEventHandler(async (event): Promise<SerpTrendResponse> => {
  const session = await auth.api.getSession({ headers: event.headers });
  if (!session?.user?.id) throw createError({ statusCode: 401 });

  const { cuid } = getRouterParams(event);

  try {
    const project = await requireProjectAccess(
      session.user.id,
      cuid as string,
      "project.read",
    );
    const domain = projectDomain(project.rootUrl ?? "");

    // Same date-range contract as GSC's performance filters (app/utils +
    // server/utils/project-performance-filters.ts) — SERP pages reuse
    // AppPrototypeDateRangeFilter and this exact server-side parser rather
    // than a second, SERP-only time picker.
    const query = getQuery(event);
    const { startDate, endDate } = normalizeProjectPerformanceRequestDateRange({
      startDate: firstQueryValue(query.startDate),
      endDate: firstQueryValue(query.endDate),
    });
    const compare =
      firstQueryValue(query.compare) === "year" ? "year" : "previous";

    const trendOfWindow = getProjectSerpTrend(
      project.id,
      domain,
      startDate,
      endDate,
    );
    const [trend, comparison, latestDay, measurementDepth] = await Promise.all([
      trendOfWindow,
      getProjectSerpComparison(project.id, domain, {
        startDate,
        endDate,
        compare,
      }),
      getProjectSerpLatestDayBreakdown(project.id, domain, startDate, endDate, {
        trend: trendOfWindow,
      }),
      serpDepthOfProject(project.id),
    ]);

    return {
      trend,
      summary: comparison.summary,
      comparisonSummary: comparison.comparisonSummary,
      deltas: comparison.deltas,
      latestDay,
      measurementDepth,
    };
  } catch (error) {
    handleServiceError(error);
  }
});
