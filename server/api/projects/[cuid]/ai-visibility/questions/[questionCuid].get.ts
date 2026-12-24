import { getAiVisibilityQuestion } from "#server/services/ai-visibility/questions";
import { auth } from "#server/utils/auth";
import { handleServiceError } from "#server/utils/service-error-http";

/** One question with every version and every run's results. */
export default defineEventHandler(async (event) => {
  const session = await auth.api.getSession({ headers: event.headers });
  if (!session?.user?.id) throw createError({ statusCode: 401 });

  const { cuid, questionCuid } = getRouterParams(event);
  if (!cuid || !questionCuid) throw createError({ statusCode: 404 });

  try {
    return await getAiVisibilityQuestion(session.user.id, cuid, questionCuid);
  } catch (error) {
    handleServiceError(error);
  }
});
