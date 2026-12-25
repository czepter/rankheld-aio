import { revokeTeamInvitation } from "#server/services/teams/team-invitations";
import { auth } from "#server/utils/auth";
import { handleServiceError } from "#server/utils/service-error-http";

/** Withdraws an invitation. Team owner only. 404 while teams are off. */
export default defineEventHandler(async (event) => {
  const session = await auth.api.getSession({ headers: event.headers });
  if (!session?.user?.id) throw createError({ statusCode: 401 });

  const { teamCuid, invitationCuid } = getRouterParams(event);
  if (!teamCuid || !invitationCuid) throw createError({ statusCode: 404 });

  try {
    return await revokeTeamInvitation(
      session.user.id,
      teamCuid,
      invitationCuid,
    );
  } catch (error) {
    handleServiceError(error);
  }
});
