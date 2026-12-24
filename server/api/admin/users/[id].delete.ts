import {
  createError,
  defineEventHandler,
  getRouterParam,
  readBody,
  setResponseStatus,
} from "h3";

import { requestAccountDeletion } from "#server/services/admin/account-deletion";
import { handleServiceError } from "#server/utils/service-error-http";
import { requireAdmin } from "#server/utils/require-admin";

export default defineEventHandler(async (event) => {
  const adminSession = await requireAdmin(event);
  const id = getRouterParam(event, "id");
  if (!id) {
    throw createError({ statusCode: 400, statusMessage: "Missing id" });
  }
  const body = await readBody<{ confirmEmail?: unknown } | undefined>(
    event,
  ).catch(() => undefined);

  try {
    const deletion = await requestAccountDeletion({
      userId: id,
      requestedBy: adminSession.user.id,
      confirmEmail:
        typeof body?.confirmEmail === "string" ? body.confirmEmail : "",
    });
    setResponseStatus(event, 202);
    return { deletion };
  } catch (error) {
    handleServiceError(error);
  }
});
