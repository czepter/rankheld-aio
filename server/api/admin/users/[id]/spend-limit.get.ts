import { getAccountSpendLimit } from "#server/services/spend/account-spend";
import { handleServiceError } from "#server/utils/service-error-http";
import { requireAdmin } from "#server/utils/require-admin";

/** One account's monthly spend cap and this month's use. Admin only. */
export default defineEventHandler(async (event) => {
  await requireAdmin(event);
  const id = getRouterParam(event, "id");
  if (!id) {
    throw createError({ statusCode: 400, statusMessage: "Missing id" });
  }
  try {
    return await getAccountSpendLimit(id);
  } catch (error) {
    handleServiceError(error);
  }
});
