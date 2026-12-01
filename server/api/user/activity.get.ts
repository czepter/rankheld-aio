import { getUserActivity } from "#server/services/users/activity";
import { handleServiceError } from "#server/utils/service-error-http";
import { auth } from "#server/utils/auth";

export default defineEventHandler(async (event) => {
  const session = await auth.api.getSession({ headers: event.headers });
  if (!session?.user?.id) throw createError({ statusCode: 401 });

  try {
    /* The user comes from the session alone; no parameter is read. */
    return await getUserActivity(session.user.id);
  } catch (error) {
    handleServiceError(error);
  }
});
