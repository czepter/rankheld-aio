import { createError, readValidatedBody } from "h3";

import { createTokenConnection } from "#server/services/analytics/token-connections";
import { auth } from "#server/utils/auth";
import { createTokenConnectionBodySchema } from "#server/utils/ga-input";
import { handleServiceError } from "#server/utils/service-error-http";

/** Checks a token with one read, stores it encrypted, answers with the sites. */
export default defineEventHandler(async (event) => {
  const session = await auth.api.getSession({ headers: event.headers });
  if (!session?.user?.id) throw createError({ statusCode: 401 });

  const body = await readValidatedBody(
    event,
    createTokenConnectionBodySchema.safeParse,
  );
  if (!body.success) {
    throw createError({
      statusCode: 400,
      statusMessage: "Invalid body",
      data: body.error.flatten(),
    });
  }

  try {
    return await createTokenConnection(session.user.id, body.data);
  } catch (error) {
    handleServiceError(error);
  }
});
