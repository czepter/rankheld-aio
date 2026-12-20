import { createError, getRouterParams, readValidatedBody } from "h3";

import { connectAnalyticsSource } from "#server/services/analytics/connect";
import { requireProjectAccess } from "#server/services/projects/access";
import { auth } from "#server/utils/auth";
import { gaConnectBodySchema } from "#server/utils/ga-input";
import { handleServiceError } from "#server/utils/service-error-http";

export default defineEventHandler(async (event) => {
  const session = await auth.api.getSession({ headers: event.headers });
  if (!session?.user?.id) throw createError({ statusCode: 401 });

  const { cuid } = getRouterParams(event) as { cuid: string };

  // Ownership before body validation: a bad body must not reveal that a
  // foreign cuid exists (same ordering as gsc-connect.post.ts).
  try {
    await requireProjectAccess(session.user.id, cuid, "google.connect");
  } catch (error) {
    handleServiceError(error);
  }

  const body = await readValidatedBody(event, gaConnectBodySchema.safeParse);
  if (!body.success) {
    throw createError({
      statusCode: 400,
      statusMessage: "Invalid body",
      data: body.error.flatten(),
    });
  }

  try {
    return await connectAnalyticsSource(session.user.id, cuid, body.data);
  } catch (error) {
    handleServiceError(error);
  }
});
