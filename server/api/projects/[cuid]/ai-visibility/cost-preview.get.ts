import { getAiVisibilityCostPreview } from "#server/services/ai-visibility/settings";
import { aiVisibilityCostPreviewQuerySchema } from "#server/utils/ai-visibility-body";
import { auth } from "#server/utils/auth";
import { handleServiceError } from "#server/utils/service-error-http";

/**
 * What the weekly checks cost with `activeQuestions` (1 to 10) active questions;
 * `scope=confirm`: in every switched-on AI search.
 */
export default defineEventHandler(async (event) => {
  const session = await auth.api.getSession({ headers: event.headers });
  if (!session?.user?.id) throw createError({ statusCode: 401 });

  const cuid = getRouterParam(event, "cuid");
  if (!cuid) throw createError({ statusCode: 404 });

  const query = await getValidatedQuery(
    event,
    aiVisibilityCostPreviewQuerySchema.safeParse,
  );
  if (!query.success) {
    throw createError({
      statusCode: 400,
      statusMessage: "Invalid query",
      data: query.error.flatten(),
    });
  }

  try {
    return await getAiVisibilityCostPreview(
      session.user.id,
      cuid,
      query.data.activeQuestions,
      query.data.scope,
    );
  } catch (error) {
    handleServiceError(error);
  }
});
