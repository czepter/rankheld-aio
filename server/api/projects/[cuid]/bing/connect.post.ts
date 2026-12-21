import {
  createError,
  defineEventHandler,
  getRouterParams,
  readValidatedBody,
} from "h3";

import { connectBingSite } from "#server/services/bing/connect";
import { requireProjectAccess } from "#server/services/projects/access";
import { auth } from "#server/utils/auth";
import { bingConnectBodySchema } from "#server/utils/bing-connect-input";
import { handleServiceError } from "#server/utils/service-error-http";

export default defineEventHandler(async (event) => {
  const session = await auth.api.getSession({ headers: event.headers });
  if (!session?.user?.id) throw createError({ statusCode: 401 });

  const { cuid } = getRouterParams(event) as { cuid: string };

  // Ownership before body validation: a bad body on a foreign project is a 404,
  // so a 400 never confirms that the cuid exists.
  try {
    await requireProjectAccess(session.user.id, cuid, "google.connect");
  } catch (error) {
    handleServiceError(error);
  }

  const body = await readValidatedBody(event, bingConnectBodySchema.safeParse);
  if (!body.success) {
    throw createError({
      statusCode: 400,
      statusMessage: "Invalid body",
      data: body.error.flatten(),
    });
  }

  try {
    return await connectBingSite(session.user.id, cuid, body.data);
  } catch (error) {
    handleServiceError(error);
  }
});
