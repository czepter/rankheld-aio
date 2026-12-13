import { getProjectSpend } from "#server/services/spend/project-spend";
import { auth } from "#server/utils/auth";
import { handleServiceError } from "#server/utils/service-error-http";

/**
 * Where a project stands against its cost limit: a state and the day a reached
 * limit ends, the month's total, limit and spend per feature (amounts only
 * unless the operator hides them from owners) and what was skipped. Never
 * carries instance amounts.
 */
export default defineEventHandler(async (event) => {
  const session = await auth.api.getSession({ headers: event.headers });
  if (!session?.user?.id) {
    throw createError({ statusCode: 401 });
  }
  const cuid = getRouterParam(event, "cuid") as string;
  try {
    return await getProjectSpend(session.user.id, cuid);
  } catch (error) {
    handleServiceError(error);
  }
});
