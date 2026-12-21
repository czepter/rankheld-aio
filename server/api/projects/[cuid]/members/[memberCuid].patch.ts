import { z } from "zod";

import { changeMemberRole } from "#server/services/teams/members";
import { auth } from "#server/utils/auth";
import { handleServiceError } from "#server/utils/service-error-http";

const bodySchema = z.strictObject({ role: z.enum(["editor", "viewer"]) });

/** Changes a member's role. Owner only; 404 while teams are off. */
export default defineEventHandler(async (event) => {
  const session = await auth.api.getSession({ headers: event.headers });
  if (!session?.user?.id) throw createError({ statusCode: 401 });

  const { cuid, memberCuid } = getRouterParams(event);
  if (!cuid || !memberCuid) throw createError({ statusCode: 404 });

  const body = await readValidatedBody(event, bodySchema.safeParse);
  if (!body.success) {
    throw createError({
      statusCode: 400,
      statusMessage: "Invalid body",
      data: body.error.flatten(),
    });
  }

  try {
    return await changeMemberRole(
      session.user.id,
      cuid,
      memberCuid,
      body.data.role,
    );
  } catch (error) {
    handleServiceError(error);
  }
});
