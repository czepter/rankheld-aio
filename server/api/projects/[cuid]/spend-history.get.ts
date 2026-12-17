import {
  getProjectSpendHistory,
  isProjectSpendPeriod,
} from "#server/services/spend/project-spend-history";
import { auth } from "#server/utils/auth";
import { handleServiceError } from "#server/utils/service-error-http";

/**
 * What the project was charged over time: per UTC day and per feature, with
 * the period before for comparison. `?period=month|90d`, default `month`.
 * Amounts only while the operator lets owners see them.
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
      statusMessage: "period must be month or 90d",
    });
  }
  const cuid = getRouterParam(event, "cuid") as string;
  try {
    return await getProjectSpendHistory(session.user.id, cuid, requested);
  } catch (error) {
    handleServiceError(error);
  }
});
