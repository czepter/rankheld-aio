import { countActiveMeasures } from "#server/services/measures/read";
import { auth } from "#server/utils/auth";
import { handleServiceError } from "#server/utils/service-error-http";

export default defineEventHandler(async (event) => {
  const session = await auth.api.getSession({ headers: event.headers });
  if (!session?.user?.id) throw createError({ statusCode: 401 });

  const projectCuid = getRouterParam(event, "cuid");
  if (!projectCuid) throw createError({ statusCode: 404 });

  try {
    return await countActiveMeasures(session.user.id, projectCuid);
  } catch (error) {
    handleServiceError(error);
  }
});
