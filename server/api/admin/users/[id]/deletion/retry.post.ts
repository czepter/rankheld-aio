import {
  createError,
  defineEventHandler,
  getRouterParam,
  setResponseStatus,
} from "h3";

import { retryAccountDeletion } from "#server/services/admin/account-deletion";
import { handleServiceError } from "#server/utils/service-error-http";
import { requireAdmin } from "#server/utils/require-admin";

export default defineEventHandler(async (event) => {
  await requireAdmin(event);
  const id = getRouterParam(event, "id");
  if (!id) {
    throw createError({ statusCode: 400, statusMessage: "Missing id" });
  }

  try {
    const deletion = await retryAccountDeletion(id);
    setResponseStatus(event, 202);
    return { deletion };
  } catch (error) {
    handleServiceError(error);
  }
});
