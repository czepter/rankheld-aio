import { deleteKeywordGroup } from "#server/services/groups/keyword-group-writes";
import { ServiceError } from "#server/services/errors";
import { auth } from "#server/utils/auth";

export default defineEventHandler(async (event) => {
  const session = await auth.api.getSession({ headers: event.headers });
  if (!session?.user?.id) throw createError({ statusCode: 401 });

  const projectCuid = getRouterParam(event, "cuid");
  if (!projectCuid) throw createError({ statusCode: 404 });

  const groupId = getRouterParam(event, "groupId") as string;

  try {
    await deleteKeywordGroup(session.user.id, projectCuid, groupId);
    return { ok: true };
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
