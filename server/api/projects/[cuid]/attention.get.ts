import { getProjectAttention } from "#server/services/performance/attention";
import { handleServiceError } from "#server/utils/service-error-http";
import { auth } from "#server/utils/auth";

export default defineEventHandler(async (event) => {
  const session = await auth.api.getSession({ headers: event.headers });

  if (!session?.user?.id) {
    throw createError({ statusCode: 401 });
  }

  const { cuid } = getRouterParams(event);

  try {
    return await getProjectAttention(session.user.id, cuid as string);
  } catch (error) {
    handleServiceError(error);
  }
});
