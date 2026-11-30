import { searchProject } from "#server/services/search/project-search";
import { handleServiceError } from "#server/utils/service-error-http";
import { auth } from "#server/utils/auth";

export default defineEventHandler(async (event) => {
  const session = await auth.api.getSession({ headers: event.headers });
  if (!session?.user?.id) throw createError({ statusCode: 401 });

  const projectCuid = getRouterParam(event, "cuid");
  if (!projectCuid) throw createError({ statusCode: 404 });

  try {
    return await searchProject(session.user.id, projectCuid, getQuery(event).q);
  } catch (error) {
    handleServiceError(error);
  }
});
