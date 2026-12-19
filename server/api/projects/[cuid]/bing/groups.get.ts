import {
  assertBingReadAccess,
  listBingGroups,
} from "#server/services/bing/read";
import { auth } from "#server/utils/auth";
import { bingGroupsQuerySchema } from "#server/utils/bing-read-input";
import { getProjectPerformanceRequestFilters } from "#server/utils/project-performance-filters";
import { handleServiceError } from "#server/utils/service-error-http";

export default defineEventHandler(async (event) => {
  const session = await auth.api.getSession({ headers: event.headers });
  if (!session?.user?.id) throw createError({ statusCode: 401 });

  const { cuid } = getRouterParams(event);
  const filters = getProjectPerformanceRequestFilters(event);

  try {
    await assertBingReadAccess(session.user.id, cuid as string);
    const parsed = bingGroupsQuerySchema.safeParse(getQuery(event));
    if (!parsed.success) {
      throw createError({ statusCode: 400, statusMessage: "invalid_query" });
    }
    return await listBingGroups(
      session.user.id,
      cuid as string,
      filters,
      parsed.data.kind,
      parsed.data.groupId,
    );
  } catch (error) {
    handleServiceError(error);
  }
});
