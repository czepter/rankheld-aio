import { getAiVisibilitySettings } from "#server/services/ai-visibility/settings";
import { auth } from "#server/utils/auth";
import { handleServiceError } from "#server/utils/service-error-http";

/** Settings and the monthly cost. 404 while AI visibility is off. */
export default defineEventHandler(async (event) => {
  const session = await auth.api.getSession({ headers: event.headers });
  if (!session?.user?.id) throw createError({ statusCode: 401 });

  const cuid = getRouterParam(event, "cuid");
  if (!cuid) throw createError({ statusCode: 404 });

  try {
    return await getAiVisibilitySettings(session.user.id, cuid);
  } catch (error) {
    handleServiceError(error);
  }
});
