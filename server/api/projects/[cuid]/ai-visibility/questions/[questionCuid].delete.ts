import { deleteAiVisibilityQuestion } from "#server/services/ai-visibility/questions";
import { auth } from "#server/utils/auth";
import { handleServiceError } from "#server/utils/service-error-http";

export default defineEventHandler(async (event) => {
  const session = await auth.api.getSession({ headers: event.headers });
  if (!session?.user?.id) throw createError({ statusCode: 401 });

  const { cuid, questionCuid } = getRouterParams(event);
  if (!cuid || !questionCuid) throw createError({ statusCode: 404 });

  try {
    return await deleteAiVisibilityQuestion(
      session.user.id,
      cuid,
      questionCuid,
    );
  } catch (error) {
    handleServiceError(error);
  }
});
