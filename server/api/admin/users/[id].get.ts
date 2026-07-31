import { createError, defineEventHandler, getRouterParam } from "h3";

import { getUser } from "#server/services/admin/users";
import { handleServiceError } from "#server/utils/service-error-http";
import { requireAdmin } from "#server/utils/require-admin";

export default defineEventHandler(async (event) => {
  await requireAdmin(event);
  const id = getRouterParam(event, "id");
  if (!id) {
    throw createError({ statusCode: 400, statusMessage: "Missing id" });
  }

  try {
    return await getUser(id);
  } catch (error) {
    handleServiceError(error);
  }
});
