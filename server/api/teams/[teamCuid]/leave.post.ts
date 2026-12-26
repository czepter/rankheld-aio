import { leaveTeam } from "#server/services/teams/team-members";
import { auth } from "#server/utils/auth";
import { handleServiceError } from "#server/utils/service-error-http";

/** A member leaves the team. Also while teams are off. */
export default defineEventHandler(async (event) => {
  const session = await auth.api.getSession({ headers: event.headers });
  if (!session?.user?.id) throw createError({ statusCode: 401 });

  const teamCuid = getRouterParam(event, "teamCuid");
  if (!teamCuid) throw createError({ statusCode: 404 });

  try {
    return await leaveTeam(session.user.id, teamCuid);
  } catch (error) {
    handleServiceError(error);
  }
});
