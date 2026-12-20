import { revokeInvitation } from "#server/services/teams/invitations";
import { auth } from "#server/utils/auth";
import { handleServiceError } from "#server/utils/service-error-http";

/** Revokes an open invitation. Owner only; 404 while teams are off. */
export default defineEventHandler(async (event) => {
  const session = await auth.api.getSession({ headers: event.headers });
  if (!session?.user?.id) throw createError({ statusCode: 401 });

  const { cuid, invitationCuid } = getRouterParams(event);
  if (!cuid || !invitationCuid) throw createError({ statusCode: 404 });

  try {
    return await revokeInvitation(session.user.id, cuid, invitationCuid);
  } catch (error) {
    handleServiceError(error);
  }
});
