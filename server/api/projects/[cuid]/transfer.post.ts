import { z } from "zod";

import { transferProject } from "#server/services/teams/members";
import { auth } from "#server/utils/auth";
import { handleServiceError } from "#server/utils/service-error-http";

const bodySchema = z.strictObject({ memberCuid: z.string().min(1).max(64) });

/**
 * The owner hands the project to a member and becomes editor. Owner only;
 * 404 while teams are off.
 */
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
    return await transferProject(session.user.id, cuid, body.data.memberCuid);
  } catch (error) {
    handleServiceError(error);
  }
});
