import { listComparisonMeasures } from "#server/services/measures/read";
import { auth } from "#server/utils/auth";
import { handleServiceError } from "#server/utils/service-error-http";

export default defineEventHandler(async (event) => {
  const session = await auth.api.getSession({ headers: event.headers });
  if (!session?.user?.id) throw createError({ statusCode: 401 });

  const projectCuid = getRouterParam(event, "cuid");
  const comparisonId = getRouterParam(event, "comparisonId");
  if (!projectCuid || !comparisonId) throw createError({ statusCode: 404 });

  try {
    return await listComparisonMeasures(
      session.user.id,
      projectCuid,
      comparisonId,
    );
  } catch (error) {
    handleServiceError(error);
  }
});
