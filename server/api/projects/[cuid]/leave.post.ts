import { leaveProject } from "#server/services/teams/members";
import { auth } from "#server/utils/auth";
import { handleServiceError } from "#server/utils/service-error-http";

/** The caller leaves the project. Editor or viewer; the owner gets 409. */
export default defineEventHandler(async (event) => {
  const session = await auth.api.getSession({ headers: event.headers });
  if (!session?.user?.id) throw createError({ statusCode: 401 });

  const cuid = getRouterParam(event, "cuid");
  if (!cuid) throw createError({ statusCode: 404 });

  try {
    return await leaveProject(session.user.id, cuid);
  } catch (error) {
    handleServiceError(error);
  }
});
