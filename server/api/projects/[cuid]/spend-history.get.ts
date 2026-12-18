import {
  getProjectSpendHistory,
  isProjectSpendPeriod,
} from "#server/services/spend/project-spend-history";
import { auth } from "#server/utils/auth";
import { handleServiceError } from "#server/utils/service-error-http";

/**
 * How much the project was used over time, in units: per UTC day and per
 * feature, with the period before for comparison, or per calendar month.
 * `?period=month|90d|months`, default `month`. No amounts.
 */
export default defineEventHandler(async (event) => {
  const session = await auth.api.getSession({ headers: event.headers });
  if (!session?.user?.id) {
    throw createError({ statusCode: 401 });
  }
  const requested = getQuery(event).period ?? "month";
  if (!isProjectSpendPeriod(requested)) {
    throw createError({
      statusCode: 400,
      statusMessage: "period must be month, 90d or months",
    });
  }
  const cuid = getRouterParam(event, "cuid") as string;
  try {
    return await getProjectSpendHistory(session.user.id, cuid, requested);
  } catch (error) {
    handleServiceError(error);
  }
});
