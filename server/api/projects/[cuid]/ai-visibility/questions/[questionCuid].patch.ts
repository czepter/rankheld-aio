import { updateAiVisibilityQuestion } from "#server/services/ai-visibility/questions";
import { aiVisibilityQuestionPatchSchema } from "#server/utils/ai-visibility-body";
import { auth } from "#server/utils/auth";
import { handleServiceError } from "#server/utils/service-error-http";

/** Changes the text, pauses or resumes a question. */
export default defineEventHandler(async (event) => {
  const session = await auth.api.getSession({ headers: event.headers });
  if (!session?.user?.id) throw createError({ statusCode: 401 });

  const { cuid, questionCuid } = getRouterParams(event);
  if (!cuid || !questionCuid) throw createError({ statusCode: 404 });

  const body = await readValidatedBody(
    event,
    aiVisibilityQuestionPatchSchema.safeParse,
  );
  if (!body.success) {
    throw createError({
      statusCode: 400,
      statusMessage: "Invalid body",
      data: body.error.flatten(),
    });
  }

  try {
    return await updateAiVisibilityQuestion(
      session.user.id,
      cuid,
      questionCuid,
      body.data,
    );
  } catch (error) {
    handleServiceError(error);
  }
});
