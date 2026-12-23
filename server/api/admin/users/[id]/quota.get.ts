import { getAccountMeasurementQuota } from "#server/services/serp/measurement-quota";
import { handleServiceError } from "#server/utils/service-error-http";
import { requireAdmin } from "#server/utils/require-admin";

/** One account's weekly measurement quota and its use. Admin only. */
export default defineEventHandler(async (event) => {
  await requireAdmin(event);
  const id = getRouterParam(event, "id");
  if (!id) {
    throw createError({ statusCode: 400, statusMessage: "Missing id" });
  }
  try {
    return await getAccountMeasurementQuota(id);
  } catch (error) {
    handleServiceError(error);
  }
});
