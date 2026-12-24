import { getAiVisibilityResults } from "#server/services/ai-visibility/results";
import { auth } from "#server/utils/auth";
import { handleServiceError } from "#server/utils/service-error-http";

/** The latest result of every active question and engine. */
export default defineEventHandler(async (event) => {
  const session = await auth.api.getSession({ headers: event.headers });
  if (!session?.user?.id) throw createError({ statusCode: 401 });

  const cuid = getRouterParam(event, "cuid");
  if (!cuid) throw createError({ statusCode: 404 });

  try {
    return await getAiVisibilityResults(session.user.id, cuid);
  } catch (error) {
    handleServiceError(error);
  }
});
