import { getAccountSerpDepth } from "#server/services/admin/account-serp-depth";
import { handleServiceError } from "#server/utils/service-error-http";
import { requireAdmin } from "#server/utils/require-admin";

/** One account's SERP depth and the one that applies. Admin only. */
export default defineEventHandler(async (event) => {
  await requireAdmin(event);
  const id = getRouterParam(event, "id");
  if (!id) {
    throw createError({ statusCode: 400, statusMessage: "Missing id" });
  }
  try {
    return await getAccountSerpDepth(id);
  } catch (error) {
    handleServiceError(error);
  }
});
