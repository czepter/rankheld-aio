import { listTeamMembers } from "#server/services/teams/team-members";
import { auth } from "#server/utils/auth";
import { handleServiceError } from "#server/utils/service-error-http";

/** Everyone in the team, the owner first. 404 while teams are off. */
export default defineEventHandler(async (event) => {
  const session = await auth.api.getSession({ headers: event.headers });
  if (!session?.user?.id) throw createError({ statusCode: 401 });

  const teamCuid = getRouterParam(event, "teamCuid");
  if (!teamCuid) throw createError({ statusCode: 404 });

  try {
    return await listTeamMembers(session.user.id, teamCuid);
  } catch (error) {
    handleServiceError(error);
  }
});
