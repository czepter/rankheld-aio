import { listAccountInvitations } from "#server/services/admin/account-invitations";
import { handleServiceError } from "#server/utils/service-error-http";
import { requireAdmin } from "#server/utils/require-admin";

/** All account invitations, newest first. Admin only. */
export default defineEventHandler(async (event) => {
  await requireAdmin(event);
  try {
    return await listAccountInvitations();
  } catch (error) {
    handleServiceError(error);
  }
});
