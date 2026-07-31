import { deleteTrackedKeywordGroup } from "#server/services/serp/group-writes";
import { handleServiceError } from "#server/utils/service-error-http";
import { auth } from "#server/utils/auth";

export default defineEventHandler(async (event) => {
  const session = await auth.api.getSession({ headers: event.headers });
  if (!session?.user?.id) throw createError({ statusCode: 401 });

  const cuid = getRouterParam(event, "cuid");
  if (!cuid) throw createError({ statusCode: 404 });

  const groupId = getRouterParam(event, "groupId") as string;

  try {
    return await deleteTrackedKeywordGroup(session.user.id, cuid, groupId);
  } catch (error) {
    handleServiceError(error);
  }
});
