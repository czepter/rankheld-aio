import { z } from "zod";

import { removeTeamProperties } from "#server/services/teams/teams";
import { auth } from "#server/utils/auth";
import { handleServiceError } from "#server/utils/service-error-http";

const bodySchema = z.strictObject({
  projectCuids: z.array(z.string().min(1).max(64)).min(1).max(50),
});

/** Takes properties out of the team, all or none. Team owner only. 404 while teams are off. */
export default defineEventHandler(async (event) => {
  const session = await auth.api.getSession({ headers: event.headers });
  if (!session?.user?.id) throw createError({ statusCode: 401 });

  const teamCuid = getRouterParam(event, "teamCuid");
  if (!teamCuid) throw createError({ statusCode: 404 });

  const body = await readValidatedBody(event, bodySchema.safeParse);
  if (!body.success) {
    throw createError({
      statusCode: 400,
      statusMessage: "Invalid body",
      data: body.error.flatten(),
    });
  }

  try {
    return await removeTeamProperties(
      session.user.id,
      teamCuid,
      body.data.projectCuids,
    );
  } catch (error) {
    handleServiceError(error);
  }
});
