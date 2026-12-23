import { getTeam } from "#server/services/teams/teams";
import { auth } from "#server/utils/auth";
import { handleServiceError } from "#server/utils/service-error-http";

/** One team with its properties. Owner and members. 404 while teams are off. */
export default defineEventHandler(async (event) => {
  const session = await auth.api.getSession({ headers: event.headers });
  if (!session?.user?.id) throw createError({ statusCode: 401 });

  const teamCuid = getRouterParam(event, "teamCuid");
  if (!teamCuid) throw createError({ statusCode: 404 });

  try {
    return await getTeam(session.user.id, teamCuid);
  } catch (error) {
    handleServiceError(error);
  }
});
