import { listTeams } from "#server/services/teams/teams";
import { auth } from "#server/utils/auth";
import { handleServiceError } from "#server/utils/service-error-http";

/** The teams the caller owns or is in. 404 while teams are off. */
export default defineEventHandler(async (event) => {
  const session = await auth.api.getSession({ headers: event.headers });
  if (!session?.user?.id) throw createError({ statusCode: 401 });

  try {
    return await listTeams(session.user.id);
  } catch (error) {
    handleServiceError(error);
  }
});
