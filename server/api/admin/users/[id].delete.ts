import { createError, defineEventHandler, getRouterParam } from "h3";

import { deleteUser } from "#server/services/admin/users";
import { handleServiceError } from "#server/utils/service-error-http";
import { requireAdmin } from "#server/utils/require-admin";

export default defineEventHandler(async (event) => {
  const adminSession = await requireAdmin(event);
  const id = getRouterParam(event, "id");
  if (!id) {
    throw createError({ statusCode: 400, statusMessage: "Missing id" });
  }

  try {
    return await deleteUser(id, adminSession.user.id);
  } catch (error) {
    handleServiceError(error);
  }
});
