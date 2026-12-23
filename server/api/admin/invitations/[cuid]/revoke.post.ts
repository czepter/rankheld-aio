import { revokeAccountInvitation } from "#server/services/admin/account-invitations";
import { handleServiceError } from "#server/utils/service-error-http";
import { requireAdmin } from "#server/utils/require-admin";

/** Ends an unused invitation. Admin only. */
export default defineEventHandler(async (event) => {
  await requireAdmin(event);
  const cuid = getRouterParam(event, "cuid");
  if (!cuid) {
    throw createError({ statusCode: 400, statusMessage: "Missing cuid" });
  }
  try {
    return await revokeAccountInvitation(cuid);
  } catch (error) {
    handleServiceError(error);
  }
});
