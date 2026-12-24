import { saveAiVisibilitySettings } from "#server/services/ai-visibility/settings";
import { aiVisibilitySettingsBodySchema } from "#server/utils/ai-visibility-body";
import { auth } from "#server/utils/auth";
import { handleServiceError } from "#server/utils/service-error-http";

/** Stores the settings; switching on needs the confirmation of the cost. */
export default defineEventHandler(async (event) => {
  const session = await auth.api.getSession({ headers: event.headers });
  if (!session?.user?.id) throw createError({ statusCode: 401 });

  const cuid = getRouterParam(event, "cuid");
  if (!cuid) throw createError({ statusCode: 404 });

  const body = await readValidatedBody(
    event,
    aiVisibilitySettingsBodySchema.safeParse,
  );
  if (!body.success) {
    throw createError({
      statusCode: 400,
      statusMessage: "Invalid body",
      data: body.error.flatten(),
    });
  }

  try {
    return await saveAiVisibilitySettings(session.user.id, cuid, body.data);
  } catch (error) {
    handleServiceError(error);
  }
});
