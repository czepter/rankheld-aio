import { ServiceError } from "#server/services/errors";
import { getTrackedKeywordGroupDetail } from "#server/services/serp/group-detail";
import { auth } from "#server/utils/auth";

export default defineEventHandler(async (event) => {
  const session = await auth.api.getSession({ headers: event.headers });
  if (!session?.user?.id) throw createError({ statusCode: 401 });

  const cuid = getRouterParam(event, "cuid");
  if (!cuid) throw createError({ statusCode: 404 });

  const groupId = getRouterParam(event, "groupId") as string;

  try {
    return await getTrackedKeywordGroupDetail(session.user.id, cuid, groupId);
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
