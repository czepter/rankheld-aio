import { listTeamInvitations } from "#server/services/teams/team-invitations";
import { auth } from "#server/utils/auth";
import { handleServiceError } from "#server/utils/service-error-http";

/** Every invitation of the team. Team owner only. 404 while teams are off. */
export default defineEventHandler(async (event) => {
  const session = await auth.api.getSession({ headers: event.headers });
  if (!session?.user?.id) throw createError({ statusCode: 401 });

  const teamCuid = getRouterParam(event, "teamCuid");
  if (!teamCuid) throw createError({ statusCode: 404 });

  try {
    return await listTeamInvitations(session.user.id, teamCuid);
  } catch (error) {
    handleServiceError(error);
  }
});
