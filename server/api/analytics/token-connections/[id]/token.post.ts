import { createError, getRouterParams, readValidatedBody } from "h3";

import { replaceConnectionToken } from "#server/services/analytics/token-connections";
import { auth } from "#server/utils/auth";
import { replaceTokenBodySchema } from "#server/utils/ga-input";
import { handleServiceError } from "#server/utils/service-error-http";

/** Replaces an expired or revoked token of the user's connection. */
export default defineEventHandler(async (event) => {
  const session = await auth.api.getSession({ headers: event.headers });
  if (!session?.user?.id) throw createError({ statusCode: 401 });

  const connectionId = Number(getRouterParams(event).id);
  if (!Number.isInteger(connectionId)) {
    throw createError({ statusCode: 400, message: "Invalid connection id" });
  }

  const body = await readValidatedBody(event, replaceTokenBodySchema.safeParse);
  if (!body.success) {
    throw createError({
      statusCode: 400,
      statusMessage: "Invalid body",
      data: body.error.flatten(),
    });
  }

  try {
    return await replaceConnectionToken(
      session.user.id,
      connectionId,
      body.data,
    );
  } catch (error) {
    handleServiceError(error);
  }
});
