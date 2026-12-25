import { revokeShareLink } from "#server/services/share/links";
import { auth } from "#server/utils/auth";
import { handleServiceError } from "#server/utils/service-error-http";

/** Revokes a share link; it stops working with the next request. Owner only. */
export default defineEventHandler(async (event) => {
  const session = await auth.api.getSession({ headers: event.headers });
  if (!session?.user?.id) throw createError({ statusCode: 401 });

  const { cuid, linkCuid } = getRouterParams(event);
  if (!cuid || !linkCuid) throw createError({ statusCode: 404 });

  try {
    return await revokeShareLink(session.user.id, cuid, linkCuid);
  } catch (error) {
    handleServiceError(error);
  }
});
