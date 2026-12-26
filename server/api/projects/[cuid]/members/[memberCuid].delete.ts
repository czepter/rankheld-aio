import { removeMember } from "#server/services/teams/members";
import { auth } from "#server/utils/auth";
import { handleServiceError } from "#server/utils/service-error-http";

/** Removes a member. Owner only. Also while teams are off. */
export default defineEventHandler(async (event) => {
  const session = await auth.api.getSession({ headers: event.headers });
  if (!session?.user?.id) throw createError({ statusCode: 401 });

  const { cuid, memberCuid } = getRouterParams(event);
  if (!cuid || !memberCuid) throw createError({ statusCode: 404 });

  try {
    return await removeMember(session.user.id, cuid, memberCuid);
  } catch (error) {
    handleServiceError(error);
  }
});
