import { z } from "zod";

import { createTeam } from "#server/services/teams/teams";
import { auth } from "#server/utils/auth";
import { handleServiceError } from "#server/utils/service-error-http";

const bodySchema = z.strictObject({ name: z.string().trim().min(1).max(80) });

/** Creates a team owned by the caller. 404 while teams are off. */
export default defineEventHandler(async (event) => {
  const session = await auth.api.getSession({ headers: event.headers });
  if (!session?.user?.id) throw createError({ statusCode: 401 });

  const body = await readValidatedBody(event, bodySchema.safeParse);
  if (!body.success) {
    throw createError({
      statusCode: 400,
      statusMessage: "Invalid body",
      data: body.error.flatten(),
    });
  }

  try {
    return await createTeam(session.user.id, body.data.name);
  } catch (error) {
    handleServiceError(error);
  }
});
