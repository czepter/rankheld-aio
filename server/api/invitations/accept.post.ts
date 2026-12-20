import { z } from "zod";

import { acceptInvitation } from "#server/services/teams/invitations";
import { auth } from "#server/utils/auth";
import { handleServiceError } from "#server/utils/service-error-http";

const bodySchema = z.strictObject({ token: z.string().min(1).max(200) });

/**
 * Accepts an invitation for the signed-in account. The account's address must
 * be the one the invitation was sent to. 404 while teams are off.
 */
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
    return await acceptInvitation(session.user.id, body.data.token);
  } catch (error) {
    handleServiceError(error);
  }
});
