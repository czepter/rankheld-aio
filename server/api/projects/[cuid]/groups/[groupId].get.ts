import { getKeywordGroupDetail } from "#server/services/groups/keyword-group-detail";
import { ServiceError } from "#server/services/errors";
import { auth } from "#server/utils/auth";
import { getProjectPerformanceRequestFilters } from "#server/utils/project-performance-filters";
import type { KeywordGroupDetailResponse } from "~~/shared/types/keyword-groups";

export default defineEventHandler(
  async (event): Promise<KeywordGroupDetailResponse> => {
    const session = await auth.api.getSession({ headers: event.headers });
    if (!session?.user?.id) throw createError({ statusCode: 401 });

    const projectCuid = getRouterParam(event, "cuid");
    if (!projectCuid) throw createError({ statusCode: 404 });

    const groupId = getRouterParam(event, "groupId") as string;
    const filters = getProjectPerformanceRequestFilters(event);

    try {
      return await getKeywordGroupDetail(
        session.user.id,
        projectCuid,
        groupId,
        filters,
      );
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
  },
);
