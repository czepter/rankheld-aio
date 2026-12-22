import { z } from "zod";

import { setProjectMails } from "#server/services/teams/mails";
import { auth } from "#server/utils/auth";
import { handleServiceError } from "#server/utils/service-error-http";

const bodySchema = z.strictObject({ enabled: z.boolean() });

/** Switches the project's mails on or off. Owner only; 404 while teams are off. */
export default defineEventHandler(async (event) => {
  const session = await auth.api.getSession({ headers: event.headers });
  if (!session?.user?.id) throw createError({ statusCode: 401 });

  const cuid = getRouterParam(event, "cuid");
  if (!cuid) throw createError({ statusCode: 404 });

  const body = await readValidatedBody(event, bodySchema.safeParse);
  if (!body.success) {
    throw createError({
      statusCode: 400,
      statusMessage: "Invalid body",
      data: body.error.flatten(),
    });
  }

  try {
    return await setProjectMails(session.user.id, cuid, body.data.enabled);
  } catch (error) {
    handleServiceError(error);
  }
});
