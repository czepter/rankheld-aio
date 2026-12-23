import { listShareLinks } from "#server/services/share/links";
import { auth } from "#server/utils/auth";
import { handleServiceError } from "#server/utils/service-error-http";

/** Open share links, then the newest ended ones. Owner only. */
export default defineEventHandler(async (event) => {
  const session = await auth.api.getSession({ headers: event.headers });
  if (!session?.user?.id) throw createError({ statusCode: 401 });

  const cuid = getRouterParam(event, "cuid");
  if (!cuid) throw createError({ statusCode: 404 });

  try {
    return await listShareLinks(session.user.id, cuid);
  } catch (error) {
    handleServiceError(error);
  }
});
