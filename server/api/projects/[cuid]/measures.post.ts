import { createMeasure } from "#server/services/measures/write";
import { auth } from "#server/utils/auth";
import { createMeasureBodySchema } from "#server/utils/measure-input";
import { handleServiceError } from "#server/utils/service-error-http";

export default defineEventHandler(async (event) => {
  const session = await auth.api.getSession({ headers: event.headers });
  if (!session?.user?.id) throw createError({ statusCode: 401 });

  const projectCuid = getRouterParam(event, "cuid");
  if (!projectCuid) throw createError({ statusCode: 404 });

  const body = await readValidatedBody(
    event,
    createMeasureBodySchema.safeParse,
  );
  if (!body.success) {
    throw createError({
      statusCode: 400,
      statusMessage: "Invalid body",
      data: body.error.flatten(),
    });
  }

  try {
    return await createMeasure(session.user.id, projectCuid, body.data);
  } catch (error) {
    handleServiceError(error);
  }
});
