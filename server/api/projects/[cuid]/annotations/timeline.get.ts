import { getProjectAnnotationTimeline } from "#server/services/annotations/reads";
import { ServiceError } from "#server/services/errors";
import { auth } from "#server/utils/auth";

export default defineEventHandler(async (event) => {
  const session = await auth.api.getSession({ headers: event.headers });
  if (!session?.user?.id) throw createError({ statusCode: 401 });

  const projectCuid = getRouterParam(event, "cuid");
  if (!projectCuid) throw createError({ statusCode: 404 });

  try {
    return await getProjectAnnotationTimeline(session.user.id, projectCuid);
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
