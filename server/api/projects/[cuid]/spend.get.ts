import { getProjectSpend } from "#server/services/spend/project-spend";
import { auth } from "#server/utils/auth";
import { handleServiceError } from "#server/utils/service-error-http";

/**
 * Where a project stands against its cost limit: a state, the month's total and
 * limit (unless the operator hides amounts from owners) and what was skipped.
 * Never carries instance amounts.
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
