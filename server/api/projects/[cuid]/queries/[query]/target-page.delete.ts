import { clearKeywordQueryTargetPageForUser } from "#server/services/performance/target-pages";
import { handleServiceError } from "#server/utils/service-error-http";
import { auth } from "#server/utils/auth";

export default defineEventHandler(async (event) => {
  const session = await auth.api.getSession({ headers: event.headers });
  if (!session?.user?.id) throw createError({ statusCode: 401 });

  const { cuid, query } = getRouterParams(event);
  if (typeof cuid !== "string" || typeof query !== "string") {
    throw createError({ statusCode: 404 });
  }

  try {
    return await clearKeywordQueryTargetPageForUser(
      session.user.id,
      cuid,
      query,
    );
  } catch (error) {
    handleServiceError(error);
  }
});
