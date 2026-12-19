import { getSearchPerformanceOverview } from "#server/services/performance/search-performance-overview";
import { auth } from "#server/utils/auth";
import { getProjectPerformanceRequestFilters } from "#server/utils/project-performance-filters";
import { handleServiceError } from "#server/utils/service-error-http";
import type { SearchPerformanceSource } from "~~/shared/utils/search-performance-sources";

const SOURCES: readonly SearchPerformanceSource[] = ["google", "bing", "all"];

function parseSource(value: unknown): SearchPerformanceSource {
  const first = Array.isArray(value) ? value[0] : value;
  return SOURCES.includes(first as SearchPerformanceSource)
    ? (first as SearchPerformanceSource)
    : "google";
}

/**
 * The Search Performance overview of one source (`source=google|bing|all`,
 * default google). `google` answers exactly what `/overview` answers.
 */
export default defineEventHandler(async (event) => {
  const session = await auth.api.getSession({ headers: event.headers });
  if (!session?.user?.id) throw createError({ statusCode: 401 });

  const { cuid } = getRouterParams(event);
  const filters = getProjectPerformanceRequestFilters(event);
  const source = parseSource(getQuery(event).source);

  try {
    return await getSearchPerformanceOverview(
      session.user.id,
      cuid as string,
      filters,
      source,
    );
  } catch (error) {
    handleServiceError(error);
  }
});
