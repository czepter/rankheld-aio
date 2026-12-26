import { removeTeamMember } from "#server/services/teams/team-members";
import { auth } from "#server/utils/auth";
import { handleServiceError } from "#server/utils/service-error-http";

/** Removes a member. Team owner only. Also while teams are off. */
export default defineEventHandler(async (event) => {
  const session = await auth.api.getSession({ headers: event.headers });
  if (!session?.user?.id) throw createError({ statusCode: 401 });

  const { teamCuid, memberCuid } = getRouterParams(event);
  if (!teamCuid || !memberCuid) throw createError({ statusCode: 404 });

  try {
    return await removeTeamMember(session.user.id, teamCuid, memberCuid);
  } catch (error) {
    handleServiceError(error);
  }
});
