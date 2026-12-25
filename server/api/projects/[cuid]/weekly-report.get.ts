import { getWeeklyReport } from "#server/services/notifications/weekly-report";
import { auth } from "#server/utils/auth";
import { handleServiceError } from "#server/utils/service-error-http";

/** Whether the project's weekly report is on. Owner only. */
export default defineEventHandler(async (event) => {
  const session = await auth.api.getSession({ headers: event.headers });
  if (!session?.user?.id) throw createError({ statusCode: 401 });

  const cuid = getRouterParam(event, "cuid");
  if (!cuid) throw createError({ statusCode: 404 });

  try {
    return await getWeeklyReport(session.user.id, cuid);
  } catch (error) {
    handleServiceError(error);
  }
});
